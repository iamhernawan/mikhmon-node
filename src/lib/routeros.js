import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';

const MAX_BUFFER_BYTES = 16 * 1024 * 1024; // 16 MiB safety cap

/**
 * Minimal, zero-dependency MikroTik RouterOS API client (TCP 8728 / TLS 8729).
 * Supports both RouterOS v6.43+/v7 plain login and legacy MD5 challenge login.
 */
export class RouterOSClient {
  constructor({ host, port = 8728, ssl = false, timeout = 5000, rejectUnauthorized = true }) {
    this.host = host;
    this.port = Number(port) || (ssl ? 8729 : 8728);
    this.ssl = Boolean(ssl);
    this.timeout = timeout;
    this.rejectUnauthorized = Boolean(rejectUnauthorized);
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.waiters = [];
    this.closed = false;
    this._queue = Promise.resolve();
  }

  encodeLength(len) {
    if (len < 0x80) {
      return Buffer.from([len]);
    }
    if (len < 0x4000) {
      const val = len | 0x8000;
      return Buffer.from([(val >> 8) & 0xff, val & 0xff]);
    }
    if (len < 0x200000) {
      const val = len | 0xc00000;
      return Buffer.from([(val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff]);
    }
    if (len < 0x10000000) {
      const val = len | 0xe0000000;
      return Buffer.from([
        (val >> 24) & 0xff,
        (val >> 16) & 0xff,
        (val >> 8) & 0xff,
        val & 0xff,
      ]);
    }
    return Buffer.from([
      0xf0,
      (len >> 24) & 0xff,
      (len >> 16) & 0xff,
      (len >> 8) & 0xff,
      len & 0xff,
    ]);
  }

  encodeSentence(words) {
    const parts = [];
    for (const word of words) {
      const buf = Buffer.from(String(word), 'utf8');
      parts.push(this.encodeLength(buf.length), buf);
    }
    parts.push(Buffer.from([0x00]));
    return Buffer.concat(parts);
  }

  readLength(buf, offset = 0) {
    if (offset >= buf.length) return null;
    const b = buf[offset];
    if ((b & 0x80) === 0x00) {
      return { length: b, bytes: 1 };
    }
    if ((b & 0xc0) === 0x80) {
      if (offset + 2 > buf.length) return null;
      return { length: ((b & ~0xc0) << 8) + buf[offset + 1], bytes: 2 };
    }
    if ((b & 0xe0) === 0xc0) {
      if (offset + 3 > buf.length) return null;
      return {
        length: ((b & ~0xe0) << 16) + (buf[offset + 1] << 8) + buf[offset + 2],
        bytes: 3,
      };
    }
    if ((b & 0xf0) === 0xe0) {
      if (offset + 4 > buf.length) return null;
      return {
        length:
          ((b & ~0xf0) << 24) +
          (buf[offset + 1] << 16) +
          (buf[offset + 2] << 8) +
          buf[offset + 3],
        bytes: 4,
      };
    }
    if (offset + 5 > buf.length) return null;
    return {
      length:
        (buf[offset + 1] << 24) +
        (buf[offset + 2] << 16) +
        (buf[offset + 3] << 8) +
        buf[offset + 4],
      bytes: 5,
    };
  }

  tryDrain() {
    while (this.waiters.length > 0) {
      const sentence = this.readSentence();
      if (sentence === null) break;
      const waiter = this.waiters[0];
      waiter.sentences.push(sentence);
      if (sentence[0] === '!done' || sentence[0] === '!fatal') {
        this.waiters.shift();
        clearTimeout(waiter.timer);
        if (sentence[0] === '!fatal') {
          waiter.reject(new Error(this.parseAttrs(sentence).message || 'RouterOS fatal error'));
        } else {
          waiter.resolve(waiter.sentences);
        }
      }
    }
  }

  readSentence() {
    let offset = 0;
    const words = [];
    while (true) {
      const lenInfo = this.readLength(this.buffer, offset);
      if (!lenInfo) return null;
      const start = offset + lenInfo.bytes;
      const end = start + lenInfo.length;
      if (end > this.buffer.length) return null;
      if (lenInfo.length === 0) {
        this.buffer = this.buffer.subarray(end);
        return words;
      }
      words.push(this.buffer.subarray(start, end).toString('utf8'));
      offset = end;
    }
  }

  parseAttrs(sentence) {
    const obj = {};
    for (let i = 1; i < sentence.length; i++) {
      const word = sentence[i];
      if (word.startsWith('=')) {
        const idx = word.indexOf('=', 1);
        if (idx > 0) {
          obj[word.slice(1, idx)] = word.slice(idx + 1);
        }
      }
    }
    return obj;
  }

  connectSocket() {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        this.close();
        reject(err);
      };

      const socket = this.ssl
        ? tls.connect({
            host: this.host,
            port: this.port,
            minVersion: 'TLSv1.2',
            rejectUnauthorized: this.rejectUnauthorized,
          })
        : net.connect({ host: this.host, port: this.port });

      socket.setTimeout(this.timeout);

      const onConnect = () => {
        socket.removeListener('error', onError);
        this.socket = socket;

        socket.on('data', (chunk) => {
          if (this.buffer.length + chunk.length > MAX_BUFFER_BYTES) {
            this.failAllWaiters(new Error('RouterOS response exceeded maximum buffer size'));
            this.close();
            return;
          }
          this.buffer = Buffer.concat([this.buffer, chunk]);
          this.tryDrain();
        });

        socket.on('timeout', () => {
          this.failAllWaiters(new Error('RouterOS connection timed out'));
          this.close();
        });

        socket.on('error', (err) => {
          this.failAllWaiters(err);
          this.close();
        });

        socket.on('close', () => {
          this.closed = true;
          this.failAllWaiters(new Error('RouterOS connection closed'));
        });

        resolve();
      };

      socket.once('error', onError);
      socket.once(this.ssl ? 'secureConnect' : 'connect', onConnect);
    });
  }

  failAllWaiters(err) {
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift();
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
  }

  sendRaw(words) {
    const run = () => {
      if (!this.socket || this.closed) {
        return Promise.reject(new Error('Not connected to RouterOS'));
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = this.waiters.findIndex((w) => w.timer === timer);
          if (idx >= 0) this.waiters.splice(idx, 1);
          reject(new Error('RouterOS command timed out'));
        }, this.timeout);

        this.waiters.push({ sentences: [], resolve, reject, timer });
        this.socket.write(this.encodeSentence(words));
      });
    };

    const next = this._queue.then(run, run);
    this._queue = next.catch(() => {});
    return next;
  }

  async connect(username, password) {
    await this.connectSocket();

    // Try modern RouterOS v6.43+/v7 login first
    const first = await this.sendRaw(['/login', `=name=${username}`, `=password=${password}`]);
    const trap = first.find((s) => s[0] === '!trap');
    if (trap) {
      const msg = this.parseAttrs(trap).message || 'Invalid RouterOS username or password';
      throw new Error(msg);
    }

    const done = first.find((s) => s[0] === '!done');
    const doneAttrs = done ? this.parseAttrs(done) : {};

    // Legacy challenge-response fallback (pre-6.43)
    if (doneAttrs.ret) {
      const challenge = Buffer.from(doneAttrs.ret, 'hex');
      const md5 = crypto
        .createHash('md5')
        .update(Buffer.concat([Buffer.from([0x00]), Buffer.from(password, 'utf8'), challenge]))
        .digest('hex');
      const second = await this.sendRaw(['/login', `=name=${username}`, `=response=00${md5}`]);
      const secondTrap = second.find((s) => s[0] === '!trap');
      if (secondTrap) {
        const msg = this.parseAttrs(secondTrap).message || 'Invalid RouterOS username or password';
        throw new Error(msg);
      }
    }
  }

  async comm(command, params = {}) {
    const words = [command];
    for (const [key, value] of Object.entries(params)) {
      if (key.startsWith('?')) {
        words.push(value === '' ? key : `${key}=${value}`);
      } else {
        words.push(`=${key}=${value}`);
      }
    }
    const sentences = await this.sendRaw(words);
    const trap = sentences.find((s) => s[0] === '!trap');
    if (trap) {
      throw new Error(this.parseAttrs(trap).message || `RouterOS command failed: ${command}`);
    }
    return sentences
      .filter((s) => s[0] === '!re')
      .map((s) => this.parseAttrs(s));
  }

  close() {
    this.closed = true;
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
  }
}

export async function withRouterOS(sessionConfig, password, fn) {
  const allowInsecureEnv =
    process.env.ROUTEROS_ALLOW_INSECURE_TLS === '1' ||
    process.env.ROUTEROS_ALLOW_INSECURE_TLS === 'true';
  const client = new RouterOSClient({
    host: sessionConfig.host,
    port: sessionConfig.port,
    ssl: sessionConfig.ssl,
    timeout: 5000,
    rejectUnauthorized: !allowInsecureEnv && !sessionConfig.insecureTls,
  });
  try {
    await client.connect(sessionConfig.username, password);
    return await fn(client);
  } finally {
    client.close();
  }
}
