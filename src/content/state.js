// Shared page state (memory only; the real cache lives in the background).

const MAX_PARALLEL = 8;

const results = new Map();   // key -> data (page memory; background holds the real cache)
const inflight = new Map();  // key -> Promise
const hostInfo = new WeakMap();
const queue = [];
let running = 0;
let badgesOn = true;
let hovered = null;          // info of the tile under the mouse (for the "I" correction key)
let lastCardInfo = null;     // tile under a preview modal (modal has no ID link)
