'use strict';

// ─── Constants ───────────────────────────────────────────────────────────────
const W = 800, H = 500, FLOOR = 385;
const GRAVITY = 0.72, JUMP_VY = -17, WALK_SPD = 3.5;
const MIN_X = 65, MAX_X = 735;
const ROUND_TIME = 90; // seconds
const PUNCH_DMG = 7, KICK_DMG = 12, SPECIAL_DMG = 20;
const HURT_FRAMES = 22;
const FONT = '"Press Start 2P", "Courier New", monospace';

const GS = { TITLE: 0, INTRO: 1, FIGHT: 2, ROUND_END: 3, FINISH_HIM: 4, VICTORY: 5 };
const FS = { IDLE: 0, WALK_F: 1, WALK_B: 2, JUMP: 3, CROUCH: 4,
             PUNCH: 5, KICK: 6, SPECIAL: 7, BLOCK: 8, HURT: 9, DEAD: 10 };

// ─── Audio ────────────────────────────────────────────────────────────────────
class Audio {
  constructor() { this.ctx = null; }

  init() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
  }

  _tone(type, gainVal, dur, f0, f1) {
    if (!this.ctx) return;
    try {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.connect(g); g.connect(this.ctx.destination);
      o.type = type;
      o.frequency.setValueAtTime(f0, this.ctx.currentTime);
      if (f1) o.frequency.exponentialRampToValueAtTime(f1, this.ctx.currentTime + dur);
      g.gain.setValueAtTime(gainVal, this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
      o.start(); o.stop(this.ctx.currentTime + dur);
    } catch (_) {}
  }

  play(type) {
    if (!this.ctx) return;
    switch (type) {
      case 'punch':   this._tone('square', 0.4, 0.07, 220, 80);  break;
      case 'kick':    this._tone('square', 0.5, 0.10, 160, 60);  break;
      case 'block':   this._tone('square', 0.25, 0.06, 500, 500); break;
      case 'hit':     this._tone('sawtooth', 0.5, 0.12, 120, 40); break;
      case 'special': this._tone('sawtooth', 0.5, 0.35, 900, 200); break;
      case 'death':   this._tone('sawtooth', 0.6, 0.9, 280, 40);  break;
      case 'round': {
        [440, 554, 659, 880].forEach((f, i) => {
          setTimeout(() => this._tone('square', 0.3, 0.15, f), i * 120);
        });
        break;
      }
    }
  }
}

// ─── Particles ────────────────────────────────────────────────────────────────
class Particles {
  constructor() { this.list = []; }

  spawn(x, y, n, color, spd) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (0.5 + Math.random()) * spd;
      this.list.push({ x, y, vx: Math.cos(a) * s, vy: -Math.abs(Math.sin(a) * s) - 1.5,
                       color, life: 18 + Math.random() * 18 | 0, max: 36 });
    }
  }

  update() {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.x += p.vx; p.y += p.vy; p.vy += 0.35; p.life--;
      if (p.life <= 0) this.list.splice(i, 1);
    }
  }

  draw(ctx) {
    for (const p of this.list) {
      ctx.globalAlpha = p.life / p.max;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    ctx.globalAlpha = 1;
  }
}

// ─── Projectile ───────────────────────────────────────────────────────────────
class Projectile {
  constructor(x, y, vx, kind, owner) {
    this.x = x; this.y = y; this.vx = vx;
    this.kind = kind; this.owner = owner; this.active = true;
  }

  update() {
    this.x += this.vx;
    if (this.x < -40 || this.x > W + 40) this.active = false;
  }

  box() { return { x: this.x - 18, y: this.y - 12, w: 36, h: 24 }; }

  draw(ctx) {
    if (this.kind === 'spear') {
      const dir = Math.sign(this.vx);
      // chain
      ctx.strokeStyle = '#CC8800'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(this.x - dir * 28, this.y); ctx.lineTo(this.x, this.y); ctx.stroke();
      // head
      ctx.fillStyle = '#FF8800';
      ctx.beginPath();
      ctx.moveTo(this.x + dir * 10, this.y);
      ctx.lineTo(this.x - dir * 2, this.y - 6);
      ctx.lineTo(this.x - dir * 2, this.y + 6);
      ctx.closePath(); ctx.fill();
    } else {
      // ice orb
      const g = ctx.createRadialGradient(this.x, this.y, 2, this.x, this.y, 14);
      g.addColorStop(0, '#EEFFFF'); g.addColorStop(1, '#2266CC');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(this.x, this.y, 13, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#AADDFF'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(this.x - 8, this.y); ctx.lineTo(this.x + 8, this.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(this.x, this.y - 8); ctx.lineTo(this.x, this.y + 8); ctx.stroke();
    }
  }
}

// ─── Fighter Drawing ──────────────────────────────────────────────────────────
// Draws a ninja at (x, y=feet-center). facing=true → faces right.
function drawNinja(ctx, x, y, facing, colors, state, frozen) {
  ctx.save();
  ctx.translate(x, y);
  if (!facing) ctx.scale(-1, 1); // mirror for left-facing

  const now = Date.now();

  // Frozen tint
  if (frozen) {
    ctx.fillStyle = 'rgba(100, 180, 255, 0.35)';
    ctx.fillRect(-28, -100, 56, 100);
  }

  // ── DEAD: slumped figure ─────────────────────────────────────────────────
  if (state === FS.DEAD) {
    ctx.fillStyle = colors.secondary;
    ctx.fillRect(-42, -14, 65, 14); // body
    ctx.fillStyle = colors.primary;
    ctx.fillRect(-42, -24, 48, 12); // torso
    ctx.fillStyle = colors.skin;
    ctx.beginPath(); ctx.arc(28, -14, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = colors.primary;
    ctx.beginPath(); ctx.arc(28, -10, 11, Math.PI * 0.1, Math.PI * 0.9); ctx.fill();
    ctx.fillRect(17, -12, 22, 9);
    ctx.fillStyle = colors.accent; ctx.fillRect(15, -18, 28, 5);
    ctx.restore(); return;
  }

  // ── keypoints default (standing, facing right) ───────────────────────────
  let hy = -82;               // head center y
  let torsoTop = -74, torsoH = 34;
  // limbs: [shoulderX,shoulderY, elbowX,elbowY, handX,handY]
  let LA = [-14,-68, -22,-52, -24,-38]; // left arm (back)
  let RA = [ 14,-68,  22,-52,  24,-38]; // right arm (front)
  // legs: [hipX,hipY, kneeX,kneeY, footX,footY]
  let LL = [-9,-38,  -11,-20, -10,  0];
  let LR = [ 9,-38,   11,-20,  10,  0];

  switch (state) {
    case FS.IDLE: {
      const b = Math.sin(now * 0.004) * 2;
      hy += b; torsoTop += b;
      LA[1]+=b; LA[3]+=b; LA[5]+=b;
      RA[1]+=b; RA[3]+=b; RA[5]+=b;
      break;
    }
    case FS.WALK_F:
    case FS.WALK_B: {
      const ph = (now / 140) % (Math.PI * 2);
      const s = Math.sin(ph);
      LL = [-9,-38, -11-s*8,-20, -9-s*12, s > 0 ? -s*6 : 0];
      LR = [ 9,-38,  11+s*8,-20,  9+s*12, s < 0 ? s*6  : 0];
      LA[4] = -24 + s * 10; RA[4] = 24 - s * 10;
      break;
    }
    case FS.JUMP: {
      LL = [-9,-38, -16,-22, -10,-10];
      LR = [ 9,-38,  16,-22,  10,-10];
      LA = [-14,-68, -24,-60, -28,-48];
      RA = [ 14,-68,  24,-60,  28,-48];
      break;
    }
    case FS.CROUCH: {
      hy = -56; torsoTop = -50; torsoH = 22;
      LL = [-9,-28, -18,-14, -14,  0];
      LR = [ 9,-28,  18,-14,  14,  0];
      LA = [-12,-46, -20,-32, -18,-18];
      RA = [ 12,-46,  20,-32,  18,-18];
      break;
    }
    case FS.PUNCH: {
      RA = [14,-68, 20,-66, 42,-64];
      LA = [-14,-68, -22,-60, -24,-50];
      break;
    }
    case FS.KICK: {
      LR = [9,-38, 28,-42, 46,-38];
      LL = [-9,-38, -11,-20, -10, 0];
      break;
    }
    case FS.SPECIAL: {
      const pulse = Math.sin(now * 0.025) * 4;
      RA = [14,-68, 30,-72+pulse, 46,-68+pulse];
      LA = [-14,-68, -30,-72+pulse, -46,-68+pulse];
      hy += pulse * 0.3;
      break;
    }
    case FS.BLOCK: {
      LA = [-14,-68, -8,-78,  4,-82];
      RA = [ 14,-68,  8,-78,  4,-82];
      break;
    }
    case FS.HURT: {
      RA = [14,-68, 28,-60, 32,-46];
      LA = [-14,-68, -28,-60, -32,-46];
      hy = -78;
      break;
    }
  }

  // ── Draw ─────────────────────────────────────────────────────────────────
  function limb(ax, ay, bx, by, col, lw) {
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(arguments[6]??bx, arguments[7]??by); ctx.stroke();
  }

  // back arm
  ctx.strokeStyle = colors.secondary; ctx.lineWidth = 8; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(LA[0],LA[1]); ctx.lineTo(LA[2],LA[3]); ctx.stroke();
  ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(LA[2],LA[3]); ctx.lineTo(LA[4],LA[5]); ctx.stroke();

  // back leg
  ctx.strokeStyle = colors.secondary; ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(LL[0],LL[1]); ctx.lineTo(LL[2],LL[3]); ctx.stroke();
  ctx.lineWidth = 10;
  ctx.beginPath(); ctx.moveTo(LL[2],LL[3]); ctx.lineTo(LL[4],LL[5]); ctx.stroke();

  // torso
  ctx.fillStyle = colors.primary;
  ctx.fillRect(-14, torsoTop, 28, torsoH);
  // belt
  ctx.fillStyle = colors.accent;
  ctx.fillRect(-15, torsoTop + torsoH - 9, 30, 7);

  // front leg
  ctx.strokeStyle = colors.primary; ctx.lineWidth = 11;
  ctx.beginPath(); ctx.moveTo(LR[0],LR[1]); ctx.lineTo(LR[2],LR[3]); ctx.stroke();
  ctx.lineWidth = 10;
  ctx.beginPath(); ctx.moveTo(LR[2],LR[3]); ctx.lineTo(LR[4],LR[5]); ctx.stroke();

  // front arm
  ctx.strokeStyle = colors.primary; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(RA[0],RA[1]); ctx.lineTo(RA[2],RA[3]); ctx.stroke();
  ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(RA[2],RA[3]); ctx.lineTo(RA[4],RA[5]); ctx.stroke();

  // head
  ctx.fillStyle = colors.skin;
  ctx.beginPath(); ctx.arc(0, hy, 13, 0, Math.PI * 2); ctx.fill();

  // mask (lower face)
  ctx.fillStyle = colors.primary;
  ctx.beginPath(); ctx.arc(0, hy + 4, 11, Math.PI * 0.1, Math.PI * 0.9); ctx.fill();
  ctx.fillRect(-11, hy + 2, 22, 9);

  // eyes
  ctx.fillStyle = colors.eyeColor || colors.accent;
  ctx.fillRect(-7, hy - 5, 5, 4);
  ctx.fillRect(2,  hy - 5, 5, 4);

  // headband
  ctx.fillStyle = colors.accent;
  ctx.fillRect(-14, hy - 9, 28, 5);

  ctx.restore();
}

// ─── Fighter Class ────────────────────────────────────────────────────────────
class Fighter {
  constructor(x, facing, cfg) {
    this.x = x; this.y = FLOOR; this.vx = 0; this.vy = 0;
    this.facing = facing;
    this.hp = 100; this.maxHp = 100;
    this.state = FS.IDLE;
    this.cfg = cfg;
    this.onGround = true;
    this.roundWins = 0;

    this.atkTimer = 0; this.atkDur = 0;
    this.atkType = null; this.atkActive = false; this.atkHit = false;
    this.hurtTimer = 0;
    this.frozen = false; this.frozenTimer = 0;
    this._jumpUsed = false;
    this.pendingProj = false;
    this.opponent = null;
  }

  box()    { return { x: this.x-22, y: this.y-96, w: 44, h: 96 }; }

  atkBox() {
    if (!this.atkActive || this.atkHit) return null;
    const d = this.facing ? 1 : -1;
    if (this.atkType === 'punch')
      return { x: this.x + (d>0?10:-54), y: this.y-82, w: 44, h: 26 };
    if (this.atkType === 'kick')
      return { x: this.x + (d>0?10:-60), y: this.y-56, w: 50, h: 28 };
    return null;
  }

  startAtk(type) {
    if (this.state===FS.HURT || this.state===FS.DEAD || this.frozen) return;
    if (this.atkTimer > 0) return;
    this.atkType = type; this.atkTimer = 0; this.atkActive = false;
    this.atkHit = false;
    switch (type) {
      case 'punch':   this.state = FS.PUNCH;   this.atkDur = 16; break;
      case 'kick':    this.state = FS.KICK;    this.atkDur = 23; break;
      case 'special': this.state = FS.SPECIAL; this.atkDur = 30; this.pendingProj = true; break;
    }
  }

  damage(dmg, kb, blocked) {
    if (this.state === FS.DEAD) return;
    if (this.frozen) { this.frozen = false; this.frozenTimer = 0; }
    if (blocked) { dmg = Math.max(1, dmg * 0.15 | 0); kb *= 0.3; }
    this.hp = Math.max(0, this.hp - dmg);
    const d = this.facing ? -1 : 1;
    this.vx = d * kb;
    if (!blocked) { this.state = FS.HURT; this.hurtTimer = HURT_FRAMES; }
  }

  update(keys) {
    if (this.frozen) {
      if (--this.frozenTimer <= 0) { this.frozen = false; this.state = FS.IDLE; }
      return;
    }
    if (this.state === FS.DEAD) return;

    // Hurt
    if (this.hurtTimer > 0) {
      this.hurtTimer--;
      this.x = Math.max(MIN_X, Math.min(MAX_X, this.x + this.vx));
      this.vx *= 0.65;
      if (this.hurtTimer <= 0) { this.state = FS.IDLE; this.vx = 0; }
      return;
    }

    // Active attack
    if (this.state === FS.PUNCH || this.state === FS.KICK || this.state === FS.SPECIAL) {
      this.atkTimer++;
      const su = this.atkType==='punch' ? 4 : this.atkType==='kick' ? 6 : 12;
      const ac = this.atkType==='punch' ? 4 : this.atkType==='kick' ? 5 : 3;
      this.atkActive = this.atkTimer >= su && this.atkTimer < su + ac;
      if (this.atkTimer >= this.atkDur) {
        this.atkTimer = 0; this.atkActive = false;
        this.state = this.onGround ? FS.IDLE : FS.JUMP;
      }
      if (!this.onGround) { this.vy += GRAVITY; this.y += this.vy; }
      if (this.y >= FLOOR) { this.y = FLOOR; this.vy = 0; this.onGround = true; }
      return;
    }

    if (!this.onGround) this.vy += GRAVITY;

    const K = this.cfg.keys;
    const blocking = keys[K.block] && this.onGround;
    if (blocking) {
      this.state = FS.CROUCH; this.vx = 0;
    } else {
      if (keys[K.fwd])       { this.vx = this.facing ?  WALK_SPD : -WALK_SPD; this.state = this.onGround ? FS.WALK_F : FS.JUMP; }
      else if (keys[K.back]) { this.vx = this.facing ? -WALK_SPD :  WALK_SPD; this.state = this.onGround ? FS.WALK_B : FS.JUMP; }
      else                   { this.vx = 0; if (this.onGround) this.state = FS.IDLE; }

      if (keys[K.jump] && this.onGround && !this._jumpUsed) {
        this.vy = JUMP_VY; this.onGround = false; this.state = FS.JUMP; this._jumpUsed = true;
      }
      if (!keys[K.jump]) this._jumpUsed = false;
    }

    this.x = Math.max(MIN_X, Math.min(MAX_X, this.x + this.vx));
    this.y += this.vy;
    if (this.y >= FLOOR) {
      this.y = FLOOR; this.vy = 0;
      if (!this.onGround) { this.onGround = true; if (this.state===FS.JUMP) this.state=FS.IDLE; }
    }

    if (this.opponent) this.facing = this.opponent.x > this.x;
  }

  draw(ctx) { drawNinja(ctx, this.x, this.y, this.facing, this.cfg.colors, this.state, this.frozen); }
}

// ─── Overlap helper ───────────────────────────────────────────────────────────
function overlap(a, b) {
  return a.x < b.x+b.w && a.x+a.w > b.x && a.y < b.y+b.h && a.y+a.h > b.y;
}

// ─── Game ─────────────────────────────────────────────────────────────────────
class Game {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.snd = new Audio();
    this.parts = new Particles();
    this.projs = [];
    this.keys = {};
    this.gs = GS.TITLE;
    this.round = 1;
    this.roundTimer = ROUND_TIME * 60;
    this.introTimer = 0;
    this.endTimer = 0;
    this.flash = { t: 0, col: '#fff' };
    this.announce = { text: '', t: 0 };
    this._setupFighters();
    this._setupInput();
    this._loop();
  }

  _setupFighters() {
    this.p1 = new Fighter(200, true, {
      name: 'SCORPION',
      keys: { fwd:'d', back:'a', jump:'w', block:'s', punch:'f', kick:'g', special:'t' },
      colors: { primary:'#BB8800', secondary:'#7a5500', accent:'#FF6600', skin:'#D4A840', eyeColor:'#FF6600' },
      projKind: 'spear'
    });
    this.p2 = new Fighter(600, false, {
      name: 'SUB-ZERO',
      keys: { fwd:'ArrowRight', back:'ArrowLeft', jump:'ArrowUp', block:'ArrowDown', punch:'1', kick:'2', special:'3' },
      colors: { primary:'#1A4DB8', secondary:'#0d2e7a', accent:'#88CCFF', skin:'#D4A840', eyeColor:'#88CCFF' },
      projKind: 'ice'
    });
    this.p1.opponent = this.p2;
    this.p2.opponent = this.p1;
  }

  _setupInput() {
    window.addEventListener('keydown', e => {
      if (!this.keys[e.key]) {
        this.keys[e.key] = true;
        this._keyPress(e.key);
      }
      if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) e.preventDefault();
    });
    window.addEventListener('keyup', e => { this.keys[e.key] = false; });
  }

  _keyPress(k) {
    this.snd.init();
    if (this.gs === GS.TITLE) { this._startGame(); return; }
    if ((this.gs === GS.ROUND_END || this.gs === GS.VICTORY) && this.endTimer > 70) {
      this.gs === GS.VICTORY ? this._resetMatch() : this._nextRound(); return;
    }
    if (this.gs !== GS.FIGHT) return;
    if (k === this.p1.cfg.keys.punch)   this.p1.startAtk('punch');
    if (k === this.p1.cfg.keys.kick)    this.p1.startAtk('kick');
    if (k === this.p1.cfg.keys.special) this.p1.startAtk('special');
    if (k === this.p2.cfg.keys.punch)   this.p2.startAtk('punch');
    if (k === this.p2.cfg.keys.kick)    this.p2.startAtk('kick');
    if (k === this.p2.cfg.keys.special) this.p2.startAtk('special');
  }

  _startGame() {
    this.gs = GS.INTRO; this.introTimer = 130;
    this.snd.play('round');
  }

  _resetMatch() {
    this._setupFighters(); this.round = 1;
    this.projs = []; this.parts.list = [];
    this.gs = GS.TITLE;
  }

  _nextRound() {
    this.round++;
    this.p1.hp = 100; this.p2.hp = 100;
    this.p1.state = this.p2.state = FS.IDLE;
    this.p1.frozen = this.p2.frozen = false;
    this.p1.frozenTimer = this.p2.frozenTimer = 0;
    this.p1.x = 200; this.p2.x = 600;
    this.p1.facing = true; this.p2.facing = false;
    this.projs = []; this.parts.list = [];
    this.roundTimer = ROUND_TIME * 60;
    this.gs = GS.INTRO; this.introTimer = 130;
    this.snd.play('round');
  }

  _endRound() {
    let winner = null;
    if (this.p1.hp <= 0 && this.p2.hp <= 0) { /* draw */ }
    else if (this.p1.hp <= 0) { winner = this.p2; this.p1.state = FS.DEAD; this.snd.play('death'); }
    else if (this.p2.hp <= 0) { winner = this.p1; this.p2.state = FS.DEAD; this.snd.play('death'); }
    else { winner = this.p1.hp > this.p2.hp ? this.p1 : (this.p2.hp > this.p1.hp ? this.p2 : null); }

    this.endTimer = 0;
    if (winner) {
      winner.roundWins++;
      const n = winner === this.p1 ? 1 : 2;
      if (winner.roundWins >= 2) {
        this.gs = GS.FINISH_HIM;
        this._setAnnounce(`PLAYER ${n} WINS!`);
      } else {
        this.gs = GS.ROUND_END;
        this._setAnnounce(`P${n} WINS ROUND ${this.round}!`);
      }
    } else {
      this.gs = GS.ROUND_END;
      this._setAnnounce('DRAW!');
    }
  }

  _setAnnounce(txt) { this.announce = { text: txt, t: 9999 }; }

  _update() {
    if (this.flash.t > 0) this.flash.t--;
    if (this.announce.t > 0) this.announce.t--;
    this.parts.update();

    switch (this.gs) {
      case GS.TITLE: break;

      case GS.INTRO:
        if (--this.introTimer <= 0) {
          this.gs = GS.FIGHT; this.roundTimer = ROUND_TIME * 60;
          this.announce = { text: 'FIGHT!', t: 80 };
          this.snd.play('round');
        }
        break;

      case GS.FIGHT:
        this.roundTimer--;
        this.p1.update(this.keys);
        this.p2.update(this.keys);
        this._launchPendingProjs();
        this._updateProjs();
        this._checkMelee();
        if (this.p1.hp <= 0 || this.p2.hp <= 0 || this.roundTimer <= 0) this._endRound();
        break;

      case GS.FINISH_HIM:
        if (++this.endTimer > 200) { this.gs = GS.VICTORY; this.endTimer = 0; }
        break;

      case GS.ROUND_END:
      case GS.VICTORY:
        this.endTimer++;
        break;
    }
  }

  _launchPendingProjs() {
    for (const f of [this.p1, this.p2]) {
      if (f.pendingProj && f.atkTimer === 12) {
        f.pendingProj = false;
        const d = f.facing ? 1 : -1;
        this.projs.push(new Projectile(f.x + d*20, f.y - 65, d * 9, f.cfg.projKind, f));
        this.snd.play('special');
      }
    }
  }

  _updateProjs() {
    for (let i = this.projs.length - 1; i >= 0; i--) {
      const p = this.projs[i];
      p.update();
      if (!p.active) { this.projs.splice(i, 1); continue; }
      const target = p.owner === this.p1 ? this.p2 : this.p1;
      if (target.state === FS.DEAD) continue;
      if (overlap(p.box(), target.box())) {
        const blk = target.state === FS.CROUCH;
        target.damage(SPECIAL_DMG, 5, blk);
        if (!blk && p.kind === 'ice') { target.frozen = true; target.frozenTimer = 90; }
        this.parts.spawn(target.x, target.y - 50, 12, p.kind === 'ice' ? '#88CCFF' : '#FF8800', 4);
        this.snd.play('hit');
        this.flash = { t: 6, col: '#fff' };
        p.active = false;
      }
    }
  }

  _checkMelee() {
    for (const [atk, def] of [[this.p1, this.p2], [this.p2, this.p1]]) {
      if (atk.atkHit) continue;
      const ab = atk.atkBox(); if (!ab) continue;
      if (def.state === FS.DEAD) continue;
      if (overlap(ab, def.box())) {
        atk.atkHit = true;
        const blk = def.state === FS.CROUCH || def.state === FS.BLOCK;
        const dmg = atk.atkType === 'punch' ? PUNCH_DMG : KICK_DMG;
        const kb  = atk.atkType === 'punch' ? 3 : 5;
        def.damage(dmg, kb, blk);
        if (blk) {
          this.snd.play('block');
          this.parts.spawn(def.x, def.y - 55, 5, '#FFFFFF', 3);
        } else {
          this.snd.play('hit');
          this.parts.spawn(def.x, def.y - 55, 9, '#CC2200', 5);
          this.flash = { t: 4, col: '#fff' };
        }
      }
    }
  }

  // ─── Draw ─────────────────────────────────────────────────────────────────
  _draw() {
    const ctx = this.ctx;
    this._drawArena(ctx);
    this.parts.draw(ctx);
    for (const p of this.projs) p.draw(ctx);

    if (this.gs !== GS.TITLE) {
      this.p1.draw(ctx); this.p2.draw(ctx);
      this._drawHUD(ctx);
    }

    if (this.flash.t > 0) {
      ctx.globalAlpha = this.flash.t / 8 * 0.45;
      ctx.fillStyle = this.flash.col;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    this._drawOverlay(ctx);
  }

  _drawArena(ctx) {
    // Sky
    const sky = ctx.createLinearGradient(0, 0, 0, FLOOR);
    sky.addColorStop(0, '#080008'); sky.addColorStop(0.6, '#180010'); sky.addColorStop(1, '#280818');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, FLOOR);

    // Pillars
    for (let i = 0; i < 5; i++) {
      const px = 80 + i * 160;
      ctx.fillStyle = '#180508'; ctx.fillRect(px-22, 80, 44, FLOOR - 80);
      ctx.fillStyle = '#280810'; ctx.fillRect(px-26, 75, 52, 14);
      ctx.fillStyle = '#380a14'; ctx.fillRect(px-14, 65, 28, 16);
    }

    // Torches
    const t = Date.now() / 100;
    for (let i = 0; i < 4; i++) this._drawTorch(ctx, 130 + i * 185, 128, t + i * 1.7);

    // Ground
    const gnd = ctx.createLinearGradient(0, FLOOR, 0, H);
    gnd.addColorStop(0, '#3a0e08'); gnd.addColorStop(1, '#1a0508');
    ctx.fillStyle = gnd; ctx.fillRect(0, FLOOR, W, H - FLOOR);
    ctx.strokeStyle = '#8B2020'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, FLOOR); ctx.lineTo(W, FLOOR); ctx.stroke();

    // Ground tiles
    ctx.strokeStyle = '#50120e'; ctx.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      ctx.beginPath(); ctx.moveTo(i*100, FLOOR); ctx.lineTo(i*100, H); ctx.stroke();
    }
  }

  _drawTorch(ctx, x, y, t) {
    ctx.fillStyle = '#3a1808'; ctx.fillRect(x-4, y, 8, 28); ctx.fillRect(x-7, y-2, 14, 8);
    const fl = Math.sin(t) * 3 + Math.sin(t * 2.1) * 2;
    ctx.fillStyle = 'rgba(255,70,0,0.9)';
    ctx.beginPath(); ctx.moveTo(x-9,y); ctx.quadraticCurveTo(x-3+fl, y-16, x, y-27+fl*.5);
    ctx.quadraticCurveTo(x+3-fl, y-16, x+9, y); ctx.fill();
    ctx.fillStyle = 'rgba(255,210,0,0.9)';
    ctx.beginPath(); ctx.moveTo(x-5,y); ctx.quadraticCurveTo(x-1+fl*.5, y-11, x, y-19+fl*.3);
    ctx.quadraticCurveTo(x+1-fl*.5, y-11, x+5, y); ctx.fill();
    const gl = ctx.createRadialGradient(x, y-14, 0, x, y-14, 32);
    gl.addColorStop(0, 'rgba(255,120,0,0.28)'); gl.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, y-14, 32, 0, Math.PI*2); ctx.fill();
  }

  _drawHUD(ctx) {
    const bW = 275, bH = 22, bY = 18;
    const p1x = 30, p2x = W - 30 - bW;

    const bar = (bx, pct, flip, col) => {
      ctx.fillStyle = '#110000'; ctx.fillRect(bx, bY, bW, bH);
      const fw = bW * pct;
      const g = ctx.createLinearGradient(bx, bY, bx, bY+bH);
      g.addColorStop(0, col); g.addColorStop(1, col + '88');
      ctx.fillStyle = g;
      ctx.fillRect(flip ? bx + bW - fw : bx, bY, fw, bH);
      ctx.strokeStyle = '#555'; ctx.lineWidth = 2; ctx.strokeRect(bx, bY, bW, bH);
    };

    const c1 = this.p1.hp/100 > .5 ? '#00CC00' : this.p1.hp/100 > .25 ? '#CCCC00' : '#CC0000';
    const c2 = this.p2.hp/100 > .5 ? '#00CC00' : this.p2.hp/100 > .25 ? '#CCCC00' : '#CC0000';
    bar(p1x, this.p1.hp/100, false, c1);
    bar(p2x, this.p2.hp/100, true, c2);

    ctx.font = `10px ${FONT}`; ctx.textAlign = 'left';
    ctx.fillStyle = '#FFD700'; ctx.fillText('SCORPION', p1x+4, bY+15);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#4488FF'; ctx.fillText('SUB-ZERO', p2x+bW-4, bY+15);

    // Timer
    ctx.fillStyle = this.roundTimer < 600 ? '#FF4444' : '#FFFFFF';
    ctx.font = `20px ${FONT}`; ctx.textAlign = 'center';
    ctx.fillText(Math.max(0, Math.ceil(this.roundTimer/60)), W/2, bY+18);

    // Round win dots
    for (let i = 0; i < 2; i++) {
      ctx.fillStyle = i < this.p1.roundWins ? '#FFD700' : '#333';
      ctx.beginPath(); ctx.arc(p1x+bW-18-i*20, bY+bH+10, 7, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = i < this.p2.roundWins ? '#4488FF' : '#333';
      ctx.beginPath(); ctx.arc(p2x+18+i*20, bY+bH+10, 7, 0, Math.PI*2); ctx.fill();
    }
  }

  _bigText(ctx, txt, x, y, col, sz) {
    ctx.font = `${sz} ${FONT}`; ctx.textAlign = 'center';
    ctx.fillStyle = '#000';
    for (const [dx,dy] of [[-2,-2],[2,-2],[-2,2],[2,2]]) { ctx.fillText(txt, x+dx, y+dy); }
    ctx.fillStyle = col; ctx.fillText(txt, x, y);
  }

  _drawOverlay(ctx) {
    ctx.textAlign = 'center';
    switch (this.gs) {
      case GS.TITLE:     this._drawTitle(ctx); break;
      case GS.INTRO: {
        const alpha = Math.min(1, (130 - this.introTimer) / 20) * Math.min(1, this.introTimer / 20);
        ctx.globalAlpha = Math.max(0, alpha);
        this._bigText(ctx, `ROUND ${this.round}`, W/2, H/2, '#FFD700', '26px');
        ctx.globalAlpha = 1;
        break;
      }
      case GS.FIGHT:
        if (this.announce.t > 0) {
          ctx.globalAlpha = Math.min(1, this.announce.t / 15);
          this._bigText(ctx, this.announce.text, W/2, H/2 - 20, '#FFD700', '24px');
          ctx.globalAlpha = 1;
        }
        break;
      case GS.ROUND_END:
      case GS.VICTORY: {
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, W, H);
        this._bigText(ctx, this.announce.text, W/2, H/2 - 14, '#FFD700', '20px');
        if (this.endTimer > 70) {
          ctx.fillStyle = '#888'; ctx.font = `9px ${FONT}`;
          ctx.fillText('PRESS ANY KEY TO CONTINUE', W/2, H/2 + 40);
        }
        break;
      }
      case GS.FINISH_HIM: {
        ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 0.7 + Math.sin(Date.now() / 90) * 0.3;
        this._bigText(ctx, 'FINISH HIM!', W/2, H/2 - 28, '#CC0000', '28px');
        ctx.globalAlpha = 1;
        this._bigText(ctx, this.announce.text, W/2, H/2 + 22, '#FFD700', '18px');
        break;
      }
    }
  }

  _drawTitle(ctx) {
    ctx.fillStyle = 'rgba(0,0,0,0.72)'; ctx.fillRect(0, 0, W, H);
    // Characters in idle on title screen
    this.p1.draw(ctx); this.p2.draw(ctx);

    ctx.shadowColor = '#CC0000'; ctx.shadowBlur = 24;
    this._bigText(ctx, 'MORTAL KOMBAT', W/2, 120, '#CC0000', '28px');
    ctx.shadowBlur = 0;
    this._bigText(ctx, 'JS  EDITION', W/2, 162, '#FFD700', '15px');

    ctx.fillStyle = '#FFD700'; ctx.font = `8px ${FONT}`;
    ctx.fillText('P1: A/D Move  W Jump  S Block  F Punch  G Kick  T Special', W/2, H - 98);
    ctx.fillStyle = '#4488FF';
    ctx.fillText('P2: Arrows Move  1 Punch  2 Kick  3 Special', W/2, H - 78);

    if (Math.floor(Date.now() / 500) % 2) {
      ctx.fillStyle = '#FFF'; ctx.font = `11px ${FONT}`;
      ctx.fillText('PRESS ANY KEY TO FIGHT', W/2, H - 44);
    }
  }

  _loop() {
    this._update(); this._draw();
    requestAnimationFrame(() => this._loop());
  }
}

window.addEventListener('load', () => { new Game(document.getElementById('gameCanvas')); });
