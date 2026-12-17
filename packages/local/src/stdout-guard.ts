/**
 * MCP stdio reserves stdout for JSON-RPC frames: a single stray `console.log`
 * would corrupt the stream and drop the client's connection. Route every
 * stdout-bound console method to stderr. Imported first by the bin so it is
 * installed before any other module evaluates.
 */
const toStderr = (...args: unknown[]): void => console.error(...args);
console.log = toStderr;
console.info = toStderr;
console.debug = toStderr;
