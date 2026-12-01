const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const Clock = vm.runInNewContext(fs.readFileSync("outputs/Candy Bong Studio/music-beat.js","utf8") + "\nMusicBeatClock");
const settings = {stride:1, offset:0, rate:44, sharpness:50};
const clock = new Clock();
for (const t of [0,502,998,1505,2000]) {
  clock.expire(t); clock.observe(t,settings); clock.sample(t,settings,true);
}
assert(Math.abs(60000/clock.period - 120) < 2);
assert.equal(clock.sample(2507,settings,true).pulse > 0.94,true);
clock.observe(3002,settings);
assert(Math.abs(60000/clock.period - 120) < 2, "Missed kick changed tempo");
for (const t of [3668,4335,5002,5668,6335]) { clock.expire(t);clock.observe(t,settings); }
assert(Math.abs(60000/clock.period - 90) < 1, "Did not learn new tempo");
clock.expire(9100);assert.equal(clock.period,null);

function pulseAt(time, tweaks, audible = true) {
  const manual = new Clock();
  manual.setManual(0,120);
  let value;
  for (let t=0;t<=time;t+=5) value=manual.sample(t,{...settings,...tweaks},audible).pulse;
  return value;
}
assert(pulseAt(150,{sharpness:100}) < pulseAt(150,{sharpness:0})*0.2);
assert(pulseAt(500,{stride:2}) < 0.2);
assert.equal(pulseAt(1000,{stride:2}),1);
assert.equal(pulseAt(400,{offset:-100}),1);
assert.equal(pulseAt(600,{offset:100}),1);
assert.equal(pulseAt(500,{},false),0);
const brightness = vm.runInNewContext(fs.readFileSync("outputs/Candy Bong Studio/music-beat.js","utf8") + "\nmusicBrightness");
const volume = {loudness:100,strength:0,ceiling:100,brightnessSensitivity:100};
assert.equal(brightness(0.2,0.2,1,volume),0.2);
assert.equal(brightness(0.8,0.8,1,volume),0.8);
assert.equal(brightness(0.8,0.8,1,{...volume,ceiling:50}),0.4);
assert.equal(brightness(0.2,0.2,0,{...volume,loudness:0}),brightness(0.8,0.8,0,{...volume,loudness:0}));
assert.equal(brightness(0,0,1,{...volume,strength:100}),0);
const sensitivity = vm.runInNewContext(fs.readFileSync("outputs/Candy Bong Studio/music-beat.js","utf8") + "\nmusicSensitivity");
for (const value of [0.45, 0.55]) {
  assert.equal(sensitivity(value, 0.5, 100), value);
  assert(Math.abs(sensitivity(value, 0.5, 250) - 0.5) > 2 * Math.abs(value - 0.5));
  assert.equal(brightness(value, 1, 0, {...volume, brightnessSensitivity:250}), sensitivity(value, 0.5, 250));
}
assert.equal(sensitivity(0, 0.7, 400), 0);
assert.equal(sensitivity(1, 0.7, 400), 1);
assert.equal(brightness(0,0,1,{...volume, brightnessSensitivity:50}),0);
const {musicMeter, musicTransition, musicSolid} = vm.runInNewContext(
  fs.readFileSync("outputs/Candy Bong Studio/music-beat.js","utf8") + "\n({musicMeter,musicTransition,musicSolid})");
assert.equal(musicMeter(0.3,200),0.6);
assert.equal(musicMeter(0.8,200),1);
assert.equal(musicMeter(0.8,0),0);
assert.equal(musicTransition(0,1,100,100),0.99);
assert.equal(musicTransition(1,0,100,0),0);
const half = musicTransition(1,0,50,100);
assert(Math.abs(musicTransition(half,0,50,100) - musicTransition(1,0,100,100)) < 1e-8);
assert.deepEqual(Array.from(musicSolid([250,120,60],0.5)),[250,120,60,5]);
assert.deepEqual(Array.from(musicSolid([250,120,60],0)),[0,0,0,0]);
console.log("PASS: learned 120 BPM, predicted a missing kick, followed 90 BPM, released lock in silence, and verified sharpness, beat division and timing offset.");
