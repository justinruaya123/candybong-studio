const {chromium} = require(process.env.PW_CORE);
const assert = require("node:assert/strict");
const {spawn} = require("node:child_process");

async function checkBeatPriority(browser) {
  const page = await browser.newPage();
  try {
    await page.clock.install({time:new Date("2026-01-01T00:00:00Z")});
    await page.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
    await page.addInitScript(() => {
      const original = window.fetch;
      window.fetch = (url, init) => {
        if (String(url).endsWith("/music/outputs")) return Promise.resolve(Response.json([{id:"test", name:"Test"}]));
        if (!String(url).endsWith("/music/stream")) return original(url, init);
        return Promise.resolve(new Response(new ReadableStream({start(controller) {
          window.feed = (energy, beat = false) => controller.enqueue(new TextEncoder().encode(JSON.stringify({
            level:energy, energy, tone:0.5, position:energy, beat, bleIntervalMs:10, capturedMs:Date.now()
          }) + "\n"));
        }})));
      };
    });
    await page.goto("http://127.0.0.1:8765/#music");
    const option = page.locator("#musicBeatPriority");
    assert(await option.isChecked());
    await option.evaluate(e => e.click());
    await page.reload();
    assert.equal(await option.isChecked(),false);
    await option.evaluate(e => e.click());
    await page.waitForFunction(() => document.querySelector("#musicOutput").options.length, null, {polling:10});
    await page.evaluate(() => {
      window.sent = [];
      stick.state = "Connected";
      stick.device = {name:"Test",gatt:{connected:true}};
      function write(bytes, fast) {
        sent.push({fast, brightness:bytes[6], command:bytes[1]});
        if (window.holdNext) {
          window.holdNext = false;
          return new Promise(resolve => window.releaseWrite = resolve);
        }
      }
      stick.command = {uuid:COMMAND,properties:{write:true,writeWithoutResponse:true},
        writeValueWithResponse:b => write(b,false),writeValueWithoutResponse:b => write(b,true)};
      refresh();
      for (const [key, value] of Object.entries({rate:57, strength:100, transition:0, loudness:100, brightnessSensitivity:100})) {
        const e = document.getElementById("music-" + key);
        e.value = value;
        e.dispatchEvent(new Event("input"));
      }
      document.querySelector("#musicToggle").click();
    });
    const feed = async (energy, hit = false) => {
      await page.evaluate(([value, beat]) => window.feed(value,beat), [energy, hit]);
      await page.clock.runFor(1);
    };
    const advance = ms => page.clock.runFor(ms);
    const sent = () => page.evaluate(() => window.sent);
    await page.evaluate(() => window.holdNext = true);
    await feed(0.2);
    await advance(20);
    await feed(0.3);
    await feed(0.4,true);
    await advance(20);
    await feed(0.6);
    assert.equal((await sent()).length,1);
    await page.evaluate(() => window.releaseWrite());
    await advance(1);
    assert.deepEqual((await sent()).map(p => p.fast),[true,true]);
    assert((await sent())[1].brightness >= 9, "The waiting beat lost its accent");
    // A long stall must discard its expired accent, including when newer fades arrived.
    await advance(400);
    await page.evaluate(() => window.holdNext = true);
    await feed(0.12);
    await advance(22);
    await feed(0.3,true);
    const stalled = (await sent()).length;
    await advance(110);
    await page.evaluate(() => window.releaseWrite());
    assert.equal((await sent()).length,stalled);
    await option.evaluate(e => e.click());
    await advance(25);
    await feed(0.7);
    await advance(400);
    await page.evaluate(() => window.holdNext = true);
    await feed(0.11);
    await advance(20);
    await feed(0.4,true);
    await advance(20);
    await feed(0.1);
    await advance(40);
    const beforeRelease = (await sent()).length;
    const expectedLevel = await page.evaluate(() => musicSolid(musicPreview.rgb,musicPreview.level)[3]);
    await page.evaluate(() => window.releaseWrite());
    assert.equal((await sent()).length,beforeRelease + 1);
    assert.equal((await sent()).at(-1).brightness, expectedLevel, "Opt-out should keep the latest ordinary fade");
    await page.evaluate(() => document.querySelector("#musicToggle").click());
    assert.equal((await sent()).at(-1).command,18);
    console.log("PASS: busy fades dropped, fresh beat sent next, expired beat discarded, live opt-out and stop.");
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.TEST_CHROME});
  let hardware, testAudio;
  try {
    await checkBeatPriority(browser);
    const page = await browser.newPage({viewport:{width:390,height:844}});
    if (process.env.MUSIC_ISOLATED_TEST === "1") {
      // Use the virtual cable without taking over a user's active Studio capture.
      testAudio = spawn("work/music-runtime/Scripts/python.exe", ["-B","-u","-c",
        "import sys;sys.path.insert(0,'outputs/Candy Bong Studio');import music_server as m;s=m.ThreadingHTTPServer(('127.0.0.1',0),m.StudioHandler);m.PORT=s.server_port;print(m.PORT,flush=True);s.serve_forever()"],
        {stdio:["ignore","pipe","ignore"]});
      const ports = require("node:readline").createInterface({input:testAudio.stdout})[Symbol.asyncIterator]();
      const port = Number((await ports.next()).value);
      assert(port > 0);
      await page.addInitScript(port => {
        const original = window.fetch;
        window.fetch = (url, init) => original(typeof url==="string" ? url.replace("127.0.0.1:8767/music/", "127.0.0.1:"+port+"/music/") : url, init);
      },port);
    }
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      if (!localStorage.getItem("candybong.musicGradient"))
        localStorage.setItem("candybong.musicGradient", JSON.stringify(["#fcc89b","#ff5fa2"]));
    });
    await page.goto("http://127.0.0.1:8765/#music");
    await page.waitForFunction(() => document.querySelector("#musicOutput").options.length > 0);
    const options = await page.locator("#musicOutput option").allTextContents();
    const cable = options.find(n => n.includes("CABLE In 16ch"));
    await page.selectOption("#musicOutput", {label:cable});
    if (process.env.MUSIC_HARDWARE_TEST === "1") {
      hardware = spawn("python", ["-B", "work/music-hardware-test.py"], {stdio:["pipe","pipe","inherit"]});
      const lines = require("node:readline").createInterface({input:hardware.stdout})[Symbol.asyncIterator]();
      assert.equal((await lines.next()).value,"ready");
      await page.exposeFunction("sendMusicPacket", async (bytes, streaming) => {
        hardware.stdin.write((streaming ? "stream " : "") + Buffer.from(bytes).toString("hex") + "\n");
        assert.equal((await lines.next()).value,"ok");
      });
    }
    await page.click("#musicToggle");
    await page.waitForFunction(() => document.querySelector("#musicStatus").textContent.includes("Listening"));
    await page.click("#musicToggle");
    await page.click("#musicAdd");
    assert.equal(await page.locator("#musicStopBrightness1").inputValue(),"100");
    await page.locator("#musicStopBrightness1").fill("30");
    await page.locator("#music-gain").fill("160");
    await page.locator("#music-transition").fill("120");
    await page.getByLabel("Gradient color 2", {exact:true}).fill("#00ff00");
    await page.reload();
    assert.equal(await page.getByLabel("Gradient color 2", {exact:true}).inputValue(), "#00ff00");
    assert.equal(await page.locator("#musicStopBrightness1").inputValue(),"30");
    assert.equal(await page.locator("#music-gain").inputValue(),"160");
    assert.equal(await page.locator("#music-transition").inputValue(),"120");
    await page.selectOption("#musicMode", "manual");
    await page.locator("#musicBpm").fill("108");
    assert.match(await page.locator("#musicTempoStatus").innerText(), /108 BPM/);
    await page.click("#musicTap");
    await page.waitForTimeout(500);
    await page.click("#musicTap");
    const tapped = Number(await page.locator("#musicBpm").inputValue());
    assert(tapped > 95 && tapped < 130);
    await page.selectOption("#musicMode","auto");
    assert.equal(await page.locator("#music-rate").getAttribute("max"),"57");
    await page.locator("#music-rate").fill("57");
    await page.selectOption("#musicColorSource","loudness");
    await page.locator("#music-colorSensitivity").fill("250");
    await page.locator("#music-brightnessSensitivity").fill("175");
    await page.locator("#music-loudness").fill("100");
    await page.reload();
    assert.equal(await page.locator("#music-rate").inputValue(),"57");
    assert.equal(await page.locator("#music-colorSensitivity").inputValue(),"250");
    assert.equal(await page.locator("#music-brightnessSensitivity").inputValue(),"175");
    assert.equal(await page.locator("#musicColorSource").inputValue(),"loudness");
    assert.equal(await page.locator("#music-loudness").inputValue(),"100");
    await page.click("#musicReset");
    assert.equal(await page.locator("#musicStops input[type=color]").count(), 2);
    assert.equal(await page.locator("#musicStopBrightness1").inputValue(),"100");
    await page.waitForFunction(() => document.querySelector("#musicOutput").options.length > 0);
    await page.selectOption("#musicOutput", {label:cable});
    await page.evaluate(() => {
      window.packets = [];
      window.deliveryTimes = [];
      stick.state = "Connected";
      stick.device = {name:window.sendMusicPacket ? "TWICE LightStick" : "Music Sync test",gatt:{connected:true}};
      const deliver = async (bytes, streaming) => {
        const packet = Array.from(bytes);
        if (window.sendMusicPacket) await window.sendMusicPacket(packet,streaming);
        packets.push(packet);
        deliveryTimes.push(performance.now());
      };
      stick.command = {uuid:COMMAND,properties:{write:true,writeWithoutResponse:true},
        writeValueWithResponse:bytes=>deliver(bytes,false),writeValueWithoutResponse:bytes=>deliver(bytes,true)};
      refresh();
    });
    await page.click("#musicToggle");
    await page.waitForFunction(() => document.querySelector("#musicStatus").textContent.includes("Listening"));
    const fixture = spawn("work/music-runtime/Scripts/python.exe", ["-B","work/music-fixture.py"]);
    const ended = new Promise((resolve,reject)=>fixture.on("exit", code => code ? reject(new Error("Audio fixture failed")) : resolve()));
    await page.waitForFunction(() => packets.some(p => p[1]===230 && p[3]>30));
    await page.selectOption("#musicColorSource","tone");
    await page.waitForFunction(() => parseFloat(document.querySelector("#musicGradient").style.getPropertyValue("--position")) < 10);
    await page.getByLabel("Gradient color 1").fill("#0000ff");
    await page.getByLabel("Gradient color 2", {exact:true}).fill("#0000ff");
    try {
      await page.waitForFunction(() => packets.some(p => p[3]===0 && p[4]===0 && p[5]>30), null, {timeout:8000});
    } catch (error) {
      console.error(await page.evaluate(() => ({status:musicStatus.textContent, delivery:musicDelivery.textContent,
        packets:packets.slice(-8), log:document.querySelector("#events").firstChild?.textContent})));
      throw error;
    }
    await page.waitForFunction(() => /BPM · learned/.test(document.querySelector("#musicTempoStatus").textContent));
    console.log("Live beat estimate:",await page.locator("#musicTempoStatus").innerText());
    assert.match(await page.locator("#musicDelivery").innerText(),/writes\/s · 57 Hz target/);
    console.log("Music Sync delivery:", await page.locator("#musicDelivery").innerText());
    await page.screenshot({path:"work/music-mobile.png",fullPage:true});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await ended;
    await page.waitForFunction(() => packets.at(-1).slice(3,6).every(n=>n===0));
    await page.click("#musicToggle");
    await page.waitForFunction(() => packets.at(-1)[1]===18);
    assert(await page.evaluate(() => packets.every(p=>p[1]===18 || p.length===8 && p[0]===255 && p[1]===230 && p[6]<=10)));
    assert(await page.evaluate(() => packets.some(p => p[6]>0 && p[6]<10)));
    assert.equal(await page.locator("#musicLevel").evaluate(m => m.value),0);
    assert.deepEqual(errors, []);
    if (hardware) console.log("Real Bluetooth completed", await page.evaluate(()=>packets.length), "writes including lights off. Busiest one-second window:",await page.evaluate(()=>Math.max(...deliveryTimes.map(t=>deliveryTimes.filter(u=>u<=t && t-u<1000).length))));
    console.log("PASS: " + options.length + " actual outputs, preview, real loopback to stock command packets, live gradient editing, reset, persistence, silence, stop, and mobile layout.");
  } finally { hardware?.stdin.end(); await browser.close(); testAudio?.kill(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
