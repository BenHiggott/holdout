// The command console around the map: status bar, intel line, unit cards, comms log, banners,
// the extraction countdown panel and big announcements. All of it is fixed to the screen.

import Phaser from 'phaser';
import type { Soldier } from '../core/entities';
import { clock, pad2 } from '../core/format';
import { AIRDROP, EXTRACTION, UPGRADES, type UpgradeKind } from '../data/units';
import type { GameScene } from '../scenes/GameScene';
import type { ChopperState, Mission, Phase } from '../sim/Mission';
import { corners, makeText, segments, type Gfx, type Text } from './draw';
import { HUD_H, LAYOUT, TOP_H, VIEW_H, VIEW_W } from './layout';
import { C, hex } from './theme';

const LOG_X = LAYOUT.cardX + 4 * (LAYOUT.cardW + LAYOUT.cardGap);
const LOG_W = VIEW_W - LOG_X - 8;
const LOG_LINES = 4;
const EXFIL_W = 540, EXFIL_H = 76;
const EXFIL_X = VIEW_W / 2 - EXFIL_W / 2, EXFIL_Y = TOP_H + 10;

interface Card { name: Text; status: Text; role: Text; hpLabel: Text; hp: Text; skill: Text; skillVal: Text; big: Text; sub: Text }

export class Hud {
  private g: Gfx;
  /** Panels drawn over the map (exfil, announcements, banners): above the edge arrows. */
  private top: Gfx;
  private status: Text;
  private intel: Text;
  private help: Text;
  private cards: Card[];
  private logTexts: Text[];
  private banner: Text;
  private hint: Text;
  private exfil: { title: Text; sub: Text; timer: Text; label: Text };
  private announce: Text;
  private announceUntil = 0;
  private announceColor: number = C.accent;
  private lastPhase: Phase = 'setup';
  private lastChopper: ChopperState = 'none';
  private m: Mission;

  constructor(private s: GameScene) {
    this.m = s.mission;
    const t = (x: number, y: number, str: string, size: number, color: number, extra = {}) =>
      makeText(s, x, y, str, size, color, extra).setScrollFactor(0).setDepth(21);
    this.g = s.add.graphics().setDepth(20).setScrollFactor(0);
    this.top = s.add.graphics().setDepth(29).setScrollFactor(0);
    this.status = t(10, 6, '', 13, C.text);
    this.intel = t(10, 25, '', 12, C.accent);
    this.help = t(VIEW_W - 10, 8, 'DRAG/G GROUP  ARROWS SCROLL  Q SKILL  A AUTO  B FORTIFY  SPACE PAUSE  F FOG  S SOUND', 9, C.textDim).setOrigin(1, 0);

    this.cards = this.m.soldiers.map((_, i) => {
      const x = LAYOUT.cardX + i * (LAYOUT.cardW + LAYOUT.cardGap) + 10;
      const y = LAYOUT.hudTop + 8;
      return {
        name: t(x, y + 5, '', 14, C.text),
        status: t(x + LAYOUT.cardW - 20, y + 7, '', 11, C.textDim).setOrigin(1, 0),
        role: t(x, y + 23, '', 11, C.textDim),
        hpLabel: t(x, y + 40, '', 11, C.textDim),
        hp: t(x + LAYOUT.cardW - 20, y + 40, '', 11, C.text).setOrigin(1, 0),
        skill: t(x, y + 57, '', 11, C.textDim),
        skillVal: t(x + LAYOUT.cardW - 20, y + 57, '', 11, C.text).setOrigin(1, 0),
        big: t(x + LAYOUT.cardW / 2 - 10, y + 44, '', 20, C.danger).setOrigin(0.5),
        sub: t(x + LAYOUT.cardW / 2 - 10, y + 66, '', 11, C.danger).setOrigin(0.5),
      };
    });

    t(LOG_X + 10, LAYOUT.hudTop + 12, 'COMMS', 10, C.textFaint);
    this.logTexts = Array.from({ length: LOG_LINES }, (_, i) => t(LOG_X + 10, LAYOUT.hudTop + 26 + i * 15, '', 12, C.text));

    this.banner = t(VIEW_W / 2, 0, '', 15, C.text, { align: 'center', lineSpacing: 7 }).setOrigin(0.5).setDepth(31);
    this.hint = t(VIEW_W / 2, LAYOUT.hudTop - 22, '', 13, C.accent, { backgroundColor: hex(C.panel), padding: { x: 10, y: 4 } }).setOrigin(0.5).setDepth(31);

    this.exfil = {
      title: t(EXFIL_X + 14, EXFIL_Y + 9, '', 20, C.accent).setDepth(30),
      sub: t(EXFIL_X + 14, EXFIL_Y + 38, '', 11, C.text).setDepth(30),
      timer: t(EXFIL_X + EXFIL_W - 14, EXFIL_Y + 22, '', 32, C.accent).setOrigin(1, 0).setDepth(30),
      label: t(EXFIL_X + EXFIL_W - 14, EXFIL_Y + 8, '', 10, C.textDim).setOrigin(1, 0).setDepth(30),
    };
    this.announce = t(VIEW_W / 2, TOP_H + 175, '', 30, C.accent, { align: 'center', lineSpacing: 8 }).setOrigin(0.5).setDepth(32);
  }

  private say(text: string, seconds: number, color: number = C.accent) {
    this.announce.setText(text).setColor(hex(color));
    this.announceColor = color;
    this.announceUntil = this.s.time.now / 1000 + seconds;
  }

  draw(now: number) {
    const m = this.m;
    this.watchForMoments();
    this.g.clear();
    this.top.clear();
    this.drawTopBar(now);
    this.g.fillStyle(C.panel).fillRect(0, LAYOUT.hudTop, VIEW_W, HUD_H);
    this.g.lineStyle(1, C.panelEdge).lineBetween(0, LAYOUT.hudTop + 0.5, VIEW_W, LAYOUT.hudTop + 0.5);
    m.soldiers.forEach((so, i) => this.drawCard(so, i));
    this.drawLog();
    this.drawExfilPanel(now);
    this.drawAnnouncement(now);
    this.drawBanner();
    this.drawHint(now);
  }

  /** Big announcements at the moments that matter. */
  private watchForMoments() {
    const m = this.m;
    if (m.phase !== this.lastPhase) {
      if (m.phase === 'wave') this.say(`WAVE ${pad2(m.wave)} OF ${pad2(m.map.waves)}\n${m.planText(m.plan)}`, 2.4);
      if (m.phase === 'extract') this.say(`FINAL WAVE REPELLED\nEXFIL INBOUND  //  ${m.map.lz}`, 3.5);
      this.lastPhase = m.phase;
    }
    if (m.chopper !== this.lastChopper) {
      if (m.chopper === 'landed') this.say(`CHOPPER ON THE GROUND\n${EXTRACTION.groundTime} SECONDS TO DUST OFF`, 3, C.danger);
      if (m.chopper === 'departing') {
        const left = m.soldiers.filter((s) => s.alive).length;
        this.say(left ? `DUST OFF\n${left} LEFT BEHIND` : 'DUST OFF', 3, left ? C.danger : C.accent);
      }
      this.lastChopper = m.chopper;
    }
  }

  private drawTopBar(now: number) {
    const m = this.m, h = this.g;
    h.fillStyle(C.panel).fillRect(0, 0, VIEW_W, TOP_H);
    h.lineStyle(1, C.panelEdge).lineBetween(0, TOP_H - 0.5, VIEW_W, TOP_H - 0.5);
    const parts = [m.map.name, `WAVE ${pad2(m.wave)}/${pad2(m.map.waves)}`];
    if (m.phase === 'wave') parts.push(`HOSTILES ${m.attackerCount}`);
    if (m.dugInCount) parts.push(`DUG IN ${m.dugInCount}`);
    parts.push(`KILLS ${m.kills}`, `SUPPLIES ${pad2(m.supplies)}`, `T+${clock(m.missionTime)}`);
    if (this.s.paused) parts.push('PAUSED');
    if (!m.fog) parts.push('FOG OFF');
    else if (m.satellite) parts.push('SAT UPLINK');
    this.status.setText(parts.join('  //  ')).setColor(hex(this.s.paused ? C.accent : C.text));

    let intel = '';
    const final = m.plan.number === m.map.waves ? ' (FINAL)' : '';
    if (m.phase === 'setup') intel = `INTEL  WAVE ${pad2(m.plan.number)}: ${m.planText(m.plan)}   //   PRESS ENTER TO BEGIN`;
    else if (m.phase === 'intermission') intel = `INTEL  WAVE ${pad2(m.plan.number)}${final} IN ${pad2(Math.ceil(m.intermission))}S: ${m.planText(m.plan)}   //   ENTER TO START NOW`;
    else if (m.phase === 'wave') intel = `ENGAGED  WAVE ${pad2(m.wave)}: ${m.planText(m.plan)}`;
    else if (m.phase === 'extract') intel = `EXFIL  ${m.map.lz} (${m.lzRef})   //   SELECT EVERYONE WITH G AND CLICK THE LANDING ZONE`;
    this.intel.setText(intel).setColor(hex(m.phase === 'wave' ? C.textDim : C.accent))
      .setAlpha(m.phase === 'extract' ? 0.75 + 0.25 * Math.sin(now * 5) : 1);
    // the key reminder gives way when the status line gets long
    this.help.setVisible(m.active && this.status.x + this.status.width < this.help.x - this.help.width - 16);
  }

  /** The extraction countdown: when the chopper arrives, when it leaves, who's aboard. */
  private drawExfilPanel(now: number) {
    const m = this.m, h = this.top;
    const show = m.phase === 'extract';
    for (const t of Object.values(this.exfil)) t.setVisible(show);
    if (!show) return;
    const total = m.soldiers.length, aboard = m.extractedCount, left = m.soldiers.filter((s) => s.alive).length;
    const urgent = m.chopper === 'landed';
    const pulse = 0.6 + 0.4 * Math.sin(now * (urgent ? 8 : 4));
    const edge = urgent ? C.danger : C.accent;

    h.fillStyle(C.panel, 0.95).fillRect(EXFIL_X, EXFIL_Y, EXFIL_W, EXFIL_H);
    h.lineStyle(1.5, edge, pulse).strokeRect(EXFIL_X + 0.5, EXFIL_Y + 0.5, EXFIL_W, EXFIL_H);
    corners(h, EXFIL_X - 3, EXFIL_Y - 3, EXFIL_W + 6, EXFIL_H + 6, 10, edge, 1);

    const { title, sub, timer, label } = this.exfil;
    let frac = 0;
    if (m.chopper === 'inbound') {
      title.setText('EXFIL INBOUND').setColor(hex(C.accent));
      sub.setText(`${m.map.lz} AT GRID ${m.lzRef}  //  GET EVERYONE ONTO THE PAD`);
      label.setText('CHOPPER ARRIVES IN');
      timer.setText(clock(Math.max(0, m.chopperEta))).setColor(hex(C.accent));
      frac = 1 - m.chopperEta / EXTRACTION.chopperEta;
    } else if (m.chopper === 'landed') {
      title.setText('CHOPPER ON THE GROUND').setColor(hex(C.danger));
      sub.setText(`ON BOARD ${aboard} OF ${total}  //  GET EVERYONE ONTO THE PAD`);
      label.setText('LEAVES IN');
      timer.setText(clock(Math.max(0, m.chopperGround))).setColor(hex(C.danger)).setAlpha(pulse);
      frac = m.chopperGround / EXTRACTION.groundTime;
    } else {
      title.setText('DUST OFF').setColor(hex(left ? C.danger : C.accent));
      sub.setText(`${aboard} ON BOARD${left ? `  //  ${left} LEFT BEHIND` : '  //  EVERYONE IS OUT'}`);
      label.setText('');
      timer.setText('');
      frac = m.chopperDepart / EXTRACTION.departTime;
    }
    if (m.chopper !== 'landed') timer.setAlpha(1);
    sub.setColor(hex(C.text));
    h.fillStyle(C.textFaint).fillRect(EXFIL_X + 14, EXFIL_Y + EXFIL_H - 12, EXFIL_W - 28, 4);
    h.fillStyle(edge).fillRect(EXFIL_X + 14, EXFIL_Y + EXFIL_H - 12, (EXFIL_W - 28) * Math.max(0, Math.min(1, frac)), 4);
  }

  private drawAnnouncement(now: number) {
    const left = this.announceUntil - now;
    const show = left > 0 && this.m.active;
    this.announce.setVisible(show);
    if (!show) return;
    const a = Math.min(1, left / 0.6) * (0.85 + 0.15 * Math.sin(now * 10));
    this.announce.setAlpha(a);
    const b = this.announce.getBounds();
    this.top.fillStyle(C.panel, 0.85 * a).fillRect(b.x - 30, b.y - 16, b.width + 60, b.height + 32);
    this.top.lineStyle(1, this.announceColor, a).strokeRect(b.x - 30, b.y - 16, b.width + 60, b.height + 32);
  }

  private drawLog() {
    const h = this.g;
    h.lineStyle(1, C.panelEdge).strokeRect(LOG_X + 0.5, LAYOUT.hudTop + 8.5, LOG_W, LAYOUT.cardH);
    const recent = this.m.log.slice(-LOG_LINES);
    this.logTexts.forEach((t, i) => {
      const line = recent[i];
      if (!line) { t.setText(''); return; }
      const newest = i === recent.length - 1;
      const color = line.level === 'alert' ? C.danger : line.level === 'warn' ? C.accent : newest ? C.text : C.textDim;
      const msg = `T+${clock(line.time)} ${line.text}`;
      t.setText(msg.length > 44 ? msg.slice(0, 43) + '…' : msg).setColor(hex(color)).setAlpha(newest ? 1 : 0.55 + i * 0.12);
    });
  }

  private drawBanner() {
    const m = this.m, s = this.s, h = this.top;
    let banner = '';
    let bannerY = TOP_H + VIEW_H - 62;
    let edge = C.accent;
    let color = C.text;
    if (!m.active) {
      bannerY = TOP_H + VIEW_H / 2;
      const fate = (so: Soldier) => (so.dead ? ' (KIA)' : so.captured ? ' (CAPTURED)' : '');
      const roll = m.soldiers.map((so) => `${so.def.name.toUpperCase()} ${so.kills}${fate(so)}`).join('   ');
      const tail = `${m.kills} KILLS   //   SCORE ${m.score}\n\nKILLS BY SOLDIER:   ${roll}\n\nR OR CLICK TO REDEPLOY   //   M MISSION SETUP`;
      const lost = m.soldiers.filter((so) => so.dead).length;
      const captured = m.soldiers.filter((so) => so.captured).length;
      if (m.outcome === 'extracted') {
        banner = `MISSION COMPLETE\n\n${m.extractedCount} OF ${m.soldiers.length} EXTRACTED FROM ${m.map.lz}`
          + `${lost ? `   //   ${lost} KIA` : ''}${captured ? `   //   ${captured} CAPTURED` : ''}\n${m.map.waves} WAVES HELD   //   ${tail}`;
        color = C.accent;
      } else if (m.outcome === 'captured') {
        banner = `EXTRACTION FAILED\n\nTHE CHOPPER LEFT WITHOUT YOU  //  ${captured} CAPTURED${lost ? `  //  ${lost} KIA` : ''}\n${tail}`;
        edge = C.danger; color = C.danger;
      } else {
        banner = `SQUAD LOST\n\nHELD ${Math.max(0, m.wave - 1)} OF ${m.map.waves} WAVES   //   ${tail}`;
        edge = C.danger; color = C.danger;
      }
    } else if (s.paused) {
      banner = 'PAUSED\nISSUE ORDERS, THEN PRESS SPACE TO RESUME';
    } else if (m.phase === 'setup' && s.briefingOpen) {
      banner = `${m.map.name}  //  HOLD ${m.map.waves} WAVES, THEN EXTRACT FROM ${m.map.lz}\n${m.map.briefing}\n`
        + 'POSITION YOUR SQUAD   //   ARROW KEYS SCROLL THE MAP   //   B FORTIFY   //   M MISSION SETUP   //   ENTER BEGIN';
    }
    this.banner.setText(banner).setVisible(!!banner).setY(bannerY).setColor(hex(color));
    if (!banner) return;
    const b = this.banner.getBounds();
    const box = new Phaser.Geom.Rectangle(b.x - 24, b.y - 14, b.width + 48, b.height + 28);
    const cam = s.cameras.main;
    const over = m.phase === 'setup' && box.contains(s.pointer.x - cam.scrollX, s.pointer.y - cam.scrollY);
    const a = over ? 0.12 : 1;
    this.banner.setAlpha(a);
    h.fillStyle(C.panel, a).fillRect(box.x, box.y, box.width, box.height);
    h.lineStyle(1, edge, 0.9 * a).strokeRect(box.x, box.y, box.width, box.height);
  }

  private drawHint(now: number) {
    const s = this.s, m = this.m;
    let hint = '';
    const sel = s.selectedSoldier;
    if (s.mode === 'skill' && sel) hint = `${sel.def.skill.name.toUpperCase()}: CLICK A TARGET   (RIGHT-CLICK CANCELS)`;
    if (s.mode === 'fortify' && sel) {
      hint = `FORTIFY: CLICK FLOOR FOR SANDBAGS OR A WINDOW TO BOARD IT UP (${m.fortifyCost(sel, 'sandbags')} SUPPLIES)   (RIGHT-CLICK CANCELS)`;
    }
    if (s.hintTimer > 0) hint = s.hint;
    this.hint.setText(hint).setVisible(!!hint).setAlpha(s.mode !== 'move' && s.hintTimer <= 0 ? 0.75 + 0.25 * Math.sin(now * 6) : 1);
  }

  private drawCard(so: Soldier, i: number) {
    const m = this.m, h = this.g;
    const x = LAYOUT.cardX + i * (LAYOUT.cardW + LAYOUT.cardGap), y = LAYOUT.hudTop + 8;
    const card = this.cards[i];
    const selected = this.s.isSelected(i) && so.alive;
    const gone = !so.alive;
    // what became of a soldier who is no longer in the fight
    const fate = so.dead ? { big: 'KILLED IN ACTION', chip: 'KIA', sub: `T+${clock(so.diedAt)}`, color: C.danger, fill: C.kiaFill }
      : so.captured ? { big: 'CAPTURED', chip: 'MIA', sub: 'LEFT BEHIND', color: C.danger, fill: C.kiaFill }
        : so.extracted && m.active ? { big: 'ON BOARD', chip: 'ON BOARD', sub: 'AWAITING DUST OFF', color: C.friendly, fill: C.exfilFill }
          : { big: 'EXTRACTED', chip: 'SAFE', sub: 'SAFE', color: C.friendly, fill: C.exfilFill };

    if (gone) h.fillStyle(fate.fill).fillRect(x + 0.5, y + 0.5, LAYOUT.cardW, LAYOUT.cardH);
    h.lineStyle(gone ? 1.5 : 1, gone ? fate.color : selected ? C.accent : C.panelEdge, gone ? 0.8 : 1).strokeRect(x + 0.5, y + 0.5, LAYOUT.cardW, LAYOUT.cardH);
    if (selected) corners(h, x - 2, y - 2, LAYOUT.cardW + 5, LAYOUT.cardH + 5, 8, C.accent, 1);

    card.name.setText(`[${i + 1}] ${so.def.name.toUpperCase()}`).setColor(hex(gone ? C.textDim : selected ? C.accent : C.text));
    card.big.setVisible(gone).setText(fate.big).setColor(hex(fate.color));
    const subText = `${so.def.role.toUpperCase()}  //  ${fate.sub}`;
    card.sub.setVisible(gone).setText(subText.length <= 32 ? subText : fate.sub).setColor(hex(fate.color));
    card.role.setVisible(!gone).setText(`${so.def.role.toUpperCase()}${upgradeTags(so.upgrades)}${so.kills ? `   ${so.kills}K` : ''}`);
    for (const t of [card.hpLabel, card.hp, card.skill, card.skillVal]) t.setVisible(!gone);
    if (gone) { card.status.setText(fate.chip).setColor(hex(fate.color)); return; }

    let status = 'STANDBY', statusColor = C.textDim;
    if (so.opening > 0) { status = `OPENING CRATE ${Math.floor((so.opening / AIRDROP.openTime) * 100)}%`; statusColor = C.accent; }
    else if (so.job && !so.moving) { status = `BUILDING ${Math.floor((so.job.progress / so.job.time) * 100)}%`; statusColor = C.accent; }
    else if (so.job) { status = 'EN ROUTE TO BUILD'; statusColor = C.accent; }
    else if (so.moving) status = 'MOVING';
    else if (so.threatCover === 'none') { status = 'FLANKED'; statusColor = C.danger; }
    else if (so.threatCover) { status = `${so.threatCover.toUpperCase()} COVER`; statusColor = C.text; }
    else if (so.aim && so.leanTarget) status = 'ENGAGING';
    card.status.setText(status).setColor(hex(statusColor));

    const frac = so.hp / so.maxHp;
    card.hpLabel.setText('HP');
    segments(h, x + 32, y + 43, LAYOUT.cardW - 80, 8, 16, frac, frac > 0.35 ? C.friendly : C.danger);
    card.hp.setText(String(Math.ceil(so.hp))).setColor(hex(frac > 0.35 ? C.text : C.danger));

    const ready = so.skillCooldown <= 0;
    card.skill.setText(`Q  ${so.def.skill.name.toUpperCase()}${so.autoSkill ? '  · AUTO' : ''}`).setColor(hex(ready ? C.text : C.textDim));
    card.skillVal.setText(ready ? 'READY' : `${pad2(Math.ceil(so.skillCooldown))}S`).setColor(hex(ready ? C.accent : C.textDim));
    segments(h, x + 10, y + 74, LAYOUT.cardW - 20, 3, 24, ready ? 1 : 1 - so.skillCooldown / so.def.skill.cooldown, ready ? C.accent : C.friendlyDim);
  }
}

function upgradeTags(u: Partial<Record<UpgradeKind, number>>) {
  const tags = (['weapon', 'armour', 'optics'] as UpgradeKind[]).filter((k) => u[k]).map((k) => `${UPGRADES[k].short}${u[k]}`);
  return tags.length ? `   ${tags.join(' ')}` : '';
}
