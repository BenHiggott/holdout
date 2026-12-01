// RADIO CHATTER: what soldiers say, shown over their heads and in the comms log.
// {dir} = compass direction, {name} = a squadmate's name, {item} = an airdrop's contents.
// Soldiers can also have personal lines for any of these (see `lines` in units.ts).

export type ChatterKey =
  | 'contact' | 'heavy' | 'hit' | 'hurt' | 'kill' | 'manDown'
  | 'crate' | 'exfil' | 'aboard' | 'leftBehind' | 'built';

export const CHATTER: Record<ChatterKey, string[]> = {
  contact: ['CONTACT {dir}!', 'HOSTILE {dir}, ENGAGING.', 'EYES ON, {dir}.', 'MOVEMENT {dir}!'],
  heavy: ['BIG ONE {dir}!', 'HEAVY INBOUND, {dir}!'],
  hit: ["I'M HIT!", 'TAKING FIRE!', 'THAT WAS CLOSE.'],
  hurt: ['I NEED A MEDIC!', "I'M BLEEDING BAD!", "CAN'T TAKE MANY MORE OF THOSE."],
  kill: ['TANGO DOWN.', 'GOT ONE.', 'HOSTILE DOWN.', 'SCRATCH ONE.'],
  manDown: ['{name} IS DOWN!', 'MAN DOWN! {name}!', "WE'VE LOST {name}!"],
  crate: ['GOT IT. {item}.', 'CRATE SECURED: {item}.'],
  exfil: ["CHOPPER'S INBOUND. MOVE!", 'THAT\'S OUR RIDE. TO THE LZ!', 'EXFIL IS GO. MOVE OUT!'],
  aboard: ['ON BOARD!', "I'M IN!", 'ABOARD. COME ON!'],
  leftBehind: ["WAIT! DON'T LEAVE ME!", 'NO, NO, NO! COME BACK!', 'HOLD THE CHOPPER!'],
  built: ['THAT SHOULD HOLD.', 'DONE. MOVING ON.'],
};

/** Minimum seconds between the same kind of line from the same soldier. */
export const CHATTER_COOLDOWN: Record<ChatterKey, number> = {
  contact: 12, heavy: 20, hit: 8, hurt: 15, kill: 6, manDown: 0, crate: 0, exfil: 0, aboard: 0, leftBehind: 0, built: 0,
};

/** Chance that a kill gets a line at all (so it isn't constant). */
export const KILL_LINE_CHANCE = 0.3;
/** Seconds a speech bubble stays up. */
export const SPEECH_TIME = 2.8;
/** Minimum seconds between any two lines from one soldier (urgent lines ignore this). */
export const SPEECH_GAP = 2.5;
