// Loaded only by the offline test runner, never by the application.
const denied = () => {
  throw new Error("Network access is disabled during offline regression tests.");
};
globalThis.fetch = denied;
for (const moduleName of ["node:http", "node:https"]) {
  const transport = require(moduleName);
  transport.request = denied;
  transport.get = denied;
}
const net = require("node:net");
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // Allow only IPC Unix-domain sockets used by the test framework.
  const first = args[0];
  if (typeof first === "string" && first.startsWith("/")) {
    return originalConnect.apply(this, args);
  }
  if (first && typeof first === "object" && first.path && !first.port) {
    return originalConnect.apply(this, args);
  }
  return denied();
};
require("node:module").syncBuiltinESMExports();
