import dns from 'node:dns/promises';
import fs from 'node:fs';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

// Loaded only by an isolated disposable authority using the fixture principal.
// No sockets. All responses are synthetic and confer no operational credit.
export function installOfflineTransport(config = {}) {
  dns.lookup = async () => [{ address: '8.8.8.8', family: 4 }];
  let count = 0;
  https.request = (options, callback) => {
    const request = new EventEmitter();
    request.destroy = error => request.emit('error', error);
    request.end = () => {
      count++;
      const validators = config.conditional304 && typeof config.conditional304 === 'object'
        ? config.conditional304 : null;
      const headers = options.headers || {};
      const conditional = validators !== null && headers['if-none-match'] === validators.etag
        && headers['if-modified-since'] === validators.lastModified;
      if (config.log) fs.appendFileSync(config.log, JSON.stringify({
        host: options.hostname, path: options.path, count,
        ifNoneMatch: headers['if-none-match'] || null,
        ifModifiedSince: headers['if-modified-since'] || null,
      }) + '\n');
      if (config.crash === 'after-transport') process.exit(91);
      const response = new PassThrough();
      response.setTimeout = () => response;
      response.statusCode = conditional ? 304 : config.retry && count === 1 ? 503 : config.redirect && options.path !== '/final' ? 302 : 200;
      response.headers = { 'content-type': 'text/html',
        ...(validators ? { etag: validators.etag, 'last-modified': validators.lastModified } : {}) };
      if (response.statusCode === 302) response.headers.location = '/final';
      queueMicrotask(() => { callback(response); response.end(conditional ? '' : config.bodies?.['https://' + options.hostname + options.path] || config.body || '<html><body>offline terms</body></html>'); });
    };
    return request;
  };
}
