// One error type: `code` for the web app, `message` a plain sentence a person can read, `status` the HTTP status.
export class BridgeError extends Error {
  constructor(code, message, status = 400) { super(message); this.name = "BridgeError"; this.code = code; this.status = status; }
}
