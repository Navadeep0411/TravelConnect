// Real-time layer (Socket.IO): chat messages and live notifications.
// In production, push notifications for closed apps would go through Firebase Cloud Messaging.
const { Server } = require("socket.io");
const auth = require("./auth");

let io = null;
let onMessage = null;

function init(httpServer, handlers) {
  onMessage = handlers.onMessage;
  io = new Server(httpServer);
  io.use((socket, next) => {
    const userId = auth.userIdFromToken(socket.handshake.auth?.token);
    if (!userId) return next(new Error("unauthorized"));
    socket.data.userId = userId;
    next();
  });
  io.on("connection", (socket) => {
    socket.join(`user:${socket.data.userId}`);
    socket.on("message:send", async (payload, ack) => {
      try {
        const message = await onMessage(socket.data.userId, payload?.connectionId, payload?.body);
        if (typeof ack === "function") ack({ ok: true, message });
      } catch (err) {
        if (typeof ack === "function") ack({ ok: false, error: err.message });
      }
    });
  });
}

function emitTo(userId, event, data) {
  if (io) io.to(`user:${userId}`).emit(event, data);
}

module.exports = { init, emitTo };
