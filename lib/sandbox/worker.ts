import fs from 'fs';
import path from 'path';

function loadNativeSandbox() {
  const root = path.join(__dirname, '..', '..');
  const candidates = [
    path.join(root, 'build', 'Release', 'sandbox.node'),
    path.join(root, 'build', 'Debug', 'sandbox.node'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return require(candidate).Sandbox;
    }
  }

  throw new Error(`Could not locate native sandbox addon in: ${candidates.join(', ')}`);
}

const NativeSandbox = loadNativeSandbox();

const RUNTIME = fs.readFileSync(path.join(__dirname, 'runtime.js')).toString();

export interface WorkerMessage {
  messageId: number;
  type: 'initialize' | 'execute' | 'callback' | 'cancel' | 'exit';
  template: string;
  code: string;
  globals: string;
  callbackId: string;
  args: string;
}

export default class Worker {
  native: any = null;

  connected: boolean = false;

  messageId: number = null;

  constructor() {
    this.native = new NativeSandbox(process.argv[2]);
  }

  initialize({ messageId, template }: WorkerMessage) {
    this.reset(true);
    this.connect();

    this.messageId = messageId;

    this._execute(RUNTIME);
    this._execute(template);
  }

  execute({ messageId, code, globals }: WorkerMessage) {
    this.reset(false);
    this.connect();

    this.messageId = messageId;

    if (globals && globals !== '{}') {
      const reserved = JSON.stringify([
        '__proto__',
        'constructor',
        'prototype',
        '_dispatch',
        'dispatch',
        'setResult',
        'setTimeout',
        'clearTimeout',
        'httpRequest',
        'console',
        'info',
        'define',
        'defineAsync',
      ]);
      this._execute(
        `(() => { const _target = global; const _defineProperty = Object.defineProperty; const _getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor; const _r = new Set(${reserved}); const _g = JSON.parse(${JSON.stringify(globals)}); `
        + 'for (const _k of Object.keys(_g)) { if (!_r.has(_k)) { const _d = _getOwnPropertyDescriptor(_target, _k); '
        + 'if (_d && \'value\' in _d) { _defineProperty(_target, _k, { value: _g[_k] }); } '
        + 'else if (_d) { _target[_k] = _g[_k]; } '
        + 'else { _defineProperty(_target, _k, { value: _g[_k], writable: true, enumerable: true, configurable: true }); } } } })();',
      );
    }

    this._execute(code);
  }

  _execute(code) {
    return this.native.execute(this.messageId, code);
  }

  reset(force) {
    if (force || !this.native.initialized) {
      this.native.initialize();
      this.native.initialized = true;
    }
  }

  connect() {
    if (this.connected) {
      return;
    }

    this.native.connect();
    this.connected = true;
  }

  disconnect() {
    if (!this.connected) {
      return;
    }

    this.native.disconnect();
    this.connected = false;
    this.messageId = null;
  }

  finish() {
    this.native.finish();
  }

  cancel({ messageId, callbackId }: WorkerMessage) {
    this.native.cancel(messageId, callbackId);
  }

  callback({ messageId, callbackId, args }: WorkerMessage) {
    this.native.callback(messageId, callbackId, JSON.stringify(args));
  }

  exit(message: WorkerMessage) {
    this.disconnect();
    process.off('message', this.handleMessage);
  }

  handleMessage = (message: WorkerMessage) => {
    switch (message.type) {
      case 'initialize':
        this.initialize(message);
        break;
      case 'execute':
        this.execute(message);
        break;
      case 'callback':
        this.callback(message);
        break;
      case 'cancel':
        this.cancel(message);
        break;
      case 'exit':
        this.exit(message);
        break;
      default:
        throw new Error('invalid message');
    }

    this.unref();
  };

  beforeExit = () => {
    this.finish();
    this.ref();
  };

  ref = () => {
    (process as any).channel.ref();
  };

  unref = () => {
    (process as any).channel.unref();
  };
}

const worker = new Worker();

process.on('beforeExit', worker.beforeExit);
process.on('message', worker.handleMessage);
