const assert = require("node:assert/strict");
const {chromium} = require(process.env.PW_CORE);

// Run against a static server or Pages. The oscillator stands in for the user's shared tab.
(async () => {
  const browser = await chromium.launch({executablePath:process.env.TEST_CHROME,
    args:["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:800}});
    const errors = [], urls = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", request => urls.push(request.url()));
    await page.addInitScript(() => {
      window.displayRequests = 0;
      const getInput = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        window.inputConstraints = constraints;
        const stream = await getInput(constraints);
        window.inputTrack = stream.getAudioTracks()[0];
        return stream;
      };
      navigator.mediaDevices.getDisplayMedia = async () => {
        window.displayRequests++;
        if (window.denyCapture) throw new DOMException("Canceled", "NotAllowedError");
        const ctx = new AudioContext();
        const dest = ctx.createMediaStreamDestination();
        const tone = ctx.createOscillator();
        tone.frequency.value = 110;
        tone.connect(dest);
        tone.start();
        await ctx.resume();
        window.tone = tone;
        window.fixtureContext = ctx;
        window.sharedTrack = dest.stream.getAudioTracks()[0];
        return dest.stream;
      };
    });
    await page.goto(process.env.STUDIO_STATIC_URL || "http://127.0.0.1:8875/");
    assert.equal(await page.title(), "Candy Bong Studio");
    await page.locator("#product").evaluate(img => img.decode());
    if (process.env.STUDIO_SCREENSHOT) await page.screenshot({path:process.env.STUDIO_SCREENSHOT});
    const manifest = await page.evaluate(async () => {
      const url = document.querySelector("link[rel=manifest]").href;
      const manifest = await (await fetch(url)).json();
      return Promise.all(manifest.icons.map(async icon => {
        const image = new Image();
        image.src = new URL(icon.src, url);
        await image.decode();
        return image.naturalWidth;
      }));
    });
    assert.deepEqual(manifest, [192,512]);
    await page.click("[data-pane=music]");
    await page.locator("#musicOutput option[value='browser:microphone']").waitFor({state:"attached"});
    assert.equal(await page.inputValue("#musicOutput"), "");
    assert(await page.locator("#musicToggle").isDisabled());
    await page.click("#musicInputs");
    const namedInput = page.locator('#musicOutput option[value^="browser:input:"]').first();
    await namedInput.waitFor({state:"attached"});
    const selectedInput = await namedInput.getAttribute("value");
    await page.waitForFunction(() => window.inputTrack?.readyState === "ended");
    await page.selectOption("#musicOutput", selectedInput);
    await page.click("#musicToggle");
    await page.waitForFunction(() => document.querySelector("#musicLevel").value > 0);
    assert.deepEqual(await page.evaluate(() => inputConstraints.audio.deviceId), {exact:selectedInput.slice("browser:input:".length)});
    assert.equal(await page.evaluate(() => inputConstraints.video), false);
    await page.selectOption("#musicOutput", "browser:share");
    assert.equal(await page.evaluate(() => displayRequests), 0);
    await page.click("#musicToggle");
    await page.waitForFunction(() => document.querySelector("#musicLevel").value > 40);
    const position = () => parseFloat(document.querySelector("#musicGradient").style.getPropertyValue("--position"));
    const bass = await page.evaluate(position);
    await page.evaluate(() => { tone.frequency.value = 2200; });
    await page.waitForFunction(bass => parseFloat(document.querySelector("#musicGradient").style.getPropertyValue("--position")) > bass + 15, bass);
    await page.click("#musicToggle");
    await page.waitForFunction(() => sharedTrack.readyState === "ended" && !document.querySelector("#musicLevel").value);
    await page.evaluate(async () => { await fixtureContext.close(); window.denyCapture = true; });
    await page.click("#musicToggle");
    await page.waitForFunction(() => document.querySelector("#musicStatus").textContent.includes("permission was declined"));
    await page.selectOption("#musicOutput","browser:microphone");
    await page.click("#musicToggle");
    await page.waitForFunction(() => document.querySelector("#musicLevel").value > 0);
    await page.click("[data-pane=lighting]");
    await page.waitForFunction(() => !document.querySelector("#musicLevel").value);
    assert(!urls.some(url => url.includes(":8767/")));
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => displayRequests), 2);
    console.log("Passed named audio input selection without screen capture, explicit tab sharing, audio response, permission handling, and static-only requests.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
