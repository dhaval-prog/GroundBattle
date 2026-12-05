/** On-screen analog stick. `value` is {x, y} in [-1, 1] (y up = forward). */
export class Joystick {
  constructor(parent) {
    this.value = { x: 0, y: 0 };
    this.active = false;
    this.el = document.createElement('div');
    this.el.className = 'joystick';
    this.knob = document.createElement('div');
    this.knob.className = 'joystick-knob';
    this.el.appendChild(this.knob);
    parent.appendChild(this.el);

    const onMove = (e) => {
      if (!this.active || e.pointerId !== this.pid) return;
      const r = this.el.getBoundingClientRect();
      const radius = r.width / 2;
      let dx = e.clientX - (r.left + radius);
      let dy = e.clientY - (r.top + radius);
      const len = Math.hypot(dx, dy);
      const max = radius * 0.62;
      if (len > max) { dx *= max / len; dy *= max / len; }
      this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      this.value.x = dx / max;
      this.value.y = -dy / max;
    };
    const onUp = (e) => {
      if (e.pointerId !== this.pid) return;
      this.active = false;
      this.value.x = this.value.y = 0;
      this.knob.style.transform = 'translate(-50%, -50%)';
      this.el.classList.remove('active');
    };
    this.el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.active = true;
      this.pid = e.pointerId;
      this.el.setPointerCapture(e.pointerId);
      this.el.classList.add('active');
      onMove(e);
    });
    this.el.addEventListener('pointermove', onMove);
    this.el.addEventListener('pointerup', onUp);
    this.el.addEventListener('pointercancel', onUp);
  }

  /** Drive the stick programmatically (used for keyboard feedback/demo). */
  show(x, y) {
    if (this.active) return;
    const r = this.el.getBoundingClientRect();
    const max = (r.width / 2) * 0.62;
    this.knob.style.transform = `translate(calc(-50% + ${x * max}px), calc(-50% + ${-y * max}px))`;
    this.el.classList.toggle('active', x !== 0 || y !== 0);
  }
}
