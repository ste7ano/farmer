// Undo / redo stack for map editor actions.

export class History {
  constructor(limit = 80) {
    this.limit = limit;
    this.stack = [];
    this.index = -1;
  }

  push(entry) {
    // entry: { label, undo(), redo() }
    this.stack.splice(this.index + 1);
    this.stack.push(entry);
    if (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
  }

  canUndo() { return this.index >= 0; }
  canRedo() { return this.index < this.stack.length - 1; }

  undo() {
    if (!this.canUndo()) return null;
    const e = this.stack[this.index--];
    e.undo();
    return e.label;
  }

  redo() {
    if (!this.canRedo()) return null;
    const e = this.stack[++this.index];
    e.redo();
    return e.label;
  }

  clear() { this.stack.length = 0; this.index = -1; }
}
