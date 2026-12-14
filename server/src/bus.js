// Internal event bus so features (e.g. demo bots) can react to app events without tight coupling.
const { EventEmitter } = require("node:events");

module.exports = new EventEmitter();
