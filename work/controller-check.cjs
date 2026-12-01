const {chromium} = require(process.env.PW_CORE);
const assert = require("node:assert/strict");
async function main() {
  const browser = await chromium.launch({executablePath:process.env.TEST_CHROME,headless:true});
  try {
    const context = await browser.newContext({viewport:{width:1280,height:850}});
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.context().addInitScript(() => {
      const root = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
      const service = {uuid:root, getCharacteristics: async () => [command,response,data]};
      function char(n, properties) {
        return Object.assign(new EventTarget(), {
          uuid:root.replace("0001-", "000"+n+"-"), properties, service,
          async writeValueWithoutResponse(bytes) {
            if (!ArrayBuffer.isView(bytes)) throw new Error("Expected BufferSource");
            window.writes.push(Array.from(bytes));
            const [prefix, op, slot, page] = bytes;
            if (op===0xa5 && page===window.rejectPage) throw new Error("Simulated interrupted upload");
            let reply;
            if (op === 0xf1 && window.pixelSupport)
              reply = bytes.length === 2 ? [prefix,op,0,12,10] : [prefix,op,1,slot,page];
            if (op === 0x18) reply=[prefix,0xb4,2,1,window.versionMinor,0];
            if (op === 0xa5) {
              window.savedBytes.set(bytes.slice(4,4+Math.min(15,2304-(page-1)*15)),(page-1)*15);
              reply=[prefix,op,page,0,0];
            }
            if (op === 0xa9) reply=[prefix,op,slot,page,15,...window.savedBytes.slice((page-1)*15,page*15),0];
            if (op === 0xac) reply=[prefix,op,2,0,0];
            if (reply) {
              response.value=new DataView(Uint8Array.from(reply).buffer);
              response.dispatchEvent(new Event("characteristicvaluechanged"));
            }
          },
          async writeValueWithResponse(bytes) {window.writes.push(Array.from(bytes));},
          async startNotifications() {}, async stopNotifications() {},
          async readValue() {return new DataView(Uint8Array.of(0xcd).buffer);}
        });
      }
      const command=char(2,{writeWithoutResponse:true}),response=char(3,{notify:true,read:true}),data=char(4,{write:true});
      const device = Object.assign(new EventTarget(),{name:"TWICE LightStick",id:"test-infinity"});
      window.pickerCalls=0;window.connectCalls=0;window.linkFailures=0;
      device.gatt = { connected:false, async connect(){
          window.connectCalls++;
          if (window.hangLink) await new Promise(resolve => {window.finishLateLink=resolve;});
          if (window.linkFailures>0) {
            window.linkFailures--;
            throw new DOMException("Connection Error: Connection attempt failed.","NetworkError");
          }
          this.connected=true;return this;
        },
        disconnect(){this.connected=false;sessionStorage.setItem("test.linkReleased","yes");device.dispatchEvent(new Event("gattserverdisconnected"));},
        async getPrimaryService(){if(window.failService) throw new DOMException("Test UART service missing","NotFoundError");return service;},
        async getPrimaryServices(){if(window.failExtras) throw new DOMException("Test optional service unavailable","NotFoundError");return [service];} };
      window.writes=[]; window.versionMinor=3;window.savedBytes=new Uint8Array(2304);
      window.drop=()=>device.gatt.disconnect();
      window.notify=()=>{response.value=new DataView(Uint8Array.of(0xff,0xe9).buffer);response.dispatchEvent(new Event("characteristicvaluechanged"));};
      const bluetooth={async requestDevice(){window.pickerCalls++;localStorage.setItem("test.grant","yes");return device;}};
      if(!localStorage.getItem("test.noEnumeration")) bluetooth.getDevices=async()=>localStorage.getItem("test.grant")?[device]:[];
      Object.defineProperty(navigator,"bluetooth",{value:bluetooth});
    });
    const base = process.env.STUDIO_URL || "http://127.0.0.1:8765/";
    await page.goto(base);
    await page.screenshot({path:"work/controller-desktop.png",fullPage:true});
    assert.equal(await page.locator("#applyColor,#applyEffect,#applyPixels").count(),0);
    await page.click("[data-pane=pixels]");
    const dots = page.locator(".pixelDot");
    assert.equal(await dots.count(),22);
    await dots.nth(0).click();
    await dots.nth(12).click();
    await page.locator("#pixelColor").fill("#00ff00");
    if (new URL(base).port === "8766") {
      await page.waitForFunction(()=>document.querySelectorAll(".pixelDot")[12].getAttribute("aria-label").endsWith("#00fa00"));
      assert.equal(await dots.first().getAttribute("aria-label"),"Outer 1, #fa6464");
    }
    await page.click("#pixelOff");
    await page.waitForFunction(()=>document.querySelectorAll(".pixelDot")[12].getAttribute("aria-label")==="Mirror 1, off");
    await page.setViewportSize({width:375,height:820});
    await dots.nth(21).click();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:"work/pixel-editor-mobile.png",fullPage:true});
    await page.setViewportSize({width:1280,height:850});
    await page.click("#clearPixels");
    assert.equal(await page.locator('.pixelDot[aria-label$=", off"]').count(),22);
    await page.click("[data-pane=lighting]");
    await page.evaluate(()=>{
      const choose=navigator.bluetooth.requestDevice.bind(navigator.bluetooth);
      navigator.bluetooth.requestDevice=()=>new Promise(resolve=>{
        window.confirmStick=()=>resolve(choose());
      });
      window.restorePicker=()=>{navigator.bluetooth.requestDevice=choose;};
      window.hangLink=true;
    });
    await page.click("#pair");
    assert.equal(await page.locator("#status").innerText(),"Waiting for device selection");
    await page.evaluate(()=>window.confirmStick());
    await page.waitForFunction(()=>document.querySelector("#status").textContent==="Connecting");
    await page.waitForFunction(()=>document.querySelector("#notice").textContent.includes("TimeoutError"));
    assert(await page.locator("#pair").isEnabled());
    await page.evaluate(()=>{
      window.finishLateLink();window.restorePicker();window.hangLink=false;
      window.connectCalls=window.pickerCalls=0;
    });
    await page.evaluate(()=>window.linkFailures=10);
    await page.click("#pair");
    await page.waitForFunction(()=>document.querySelector("#status").textContent==="Disconnected");
    assert.match(await page.locator("#notice").innerText(),/NetworkError.*3 attempts/);
    assert.deepEqual(await page.evaluate(()=>[window.pickerCalls,window.connectCalls,window.writes.length]),[1,3,0]);
    await page.evaluate(()=>window.linkFailures=0);
    await page.evaluate(()=>window.failService=true);
    await page.click("#pair");
    await page.waitForFunction(()=>document.querySelector("#notice").textContent.includes("NotFoundError"));
    assert.match(await page.locator("#notice").innerText(), /Nordic UART.*NotFoundError.*Test UART service missing/i);
    await page.evaluate(()=>{window.failService=false;window.failExtras=true;window.linkFailures=2;window.connectCalls=window.pickerCalls=0;});
    await page.click("#pair");
    await page.waitForFunction(()=>document.querySelector("#status").textContent==="Connected");
    assert.equal(await page.locator("#status").innerText(),"Connected");
    assert.deepEqual(await page.evaluate(()=>[window.pickerCalls,window.connectCalls,window.writes.length]),[1,3,0]);
    for (const selector of ["#on","#off","button[title=Coral]"]) await page.click(selector);
    await page.waitForFunction(()=>writes.at(-1)?.[1]===0xe6);
    await page.selectOption("#lightMode","palette");
    await page.locator("#palette").fill("27");
    await page.waitForFunction(()=>writes.at(-1)?.[1]===0x15 && writes.at(-1)?.[3]===27);
    await page.click("[data-pane=effects]");
    for (const mode of ["shift","animation","blink","fade","slowFade","random","spin"]) {
      await page.selectOption("#effectMode",mode);
      await page.waitForFunction(op=>writes.at(-1)?.[1]===PACKET[op],mode);
    }
    await page.click("[data-pane=device]");
    await page.getByText("Echo test",{exact:true}).click();
    await page.click("#echo");
    await page.getByText("Firmware-update mode",{exact:true}).click();
    page.once("dialog", d=>d.dismiss()); await page.click("#dfu");
    page.once("dialog", d=>d.accept()); await page.click("#dfu");
    const expected=[[255,17],[255,18],[255,230,0,255,107,107,10],[255,21,0,27],[255,19,0,1],[255,20,0,1,16],[255,225,0,255,107,107,16],[255,226,0,255,107,107,16],[255,227,0,255,107,107,16],[255,228,0,0,0,0,16],[255,231,1,3],[255,233,1,2],[64,100,102,117]];
    assert.deepEqual(await page.evaluate(()=>writes.filter(b=>!(b[1]===0x15 && b[3]===0))),expected);
    await page.getByRole("button",{name:"Read",exact:true}).click();
    await page.evaluate(()=>window.notify());
    assert.match(await page.locator("#events").textContent(),/RX · Response · FF E9/);
    assert.match(await page.locator("#events").textContent(),/READ · Response · CD/);
    await page.getByRole("button",{name:"Stop notifications"}).click();
    assert(await page.getByRole("button",{name:"Listen"}).isVisible());
    await page.getByLabel("Data in hex").fill("af cc"); await page.getByRole("button",{name:"Write data"}).click();
    assert.deepEqual(await page.evaluate(()=>writes.at(-1)),[175,204]);
    await page.locator("#echoBytes").fill("GG"); await page.click("#echo");
    assert.match(await page.locator("#notice").innerText(),/hexadecimal/);
    await page.evaluate(()=>window.drop());
    assert(await page.locator("#echo").isDisabled());
    assert.equal(await page.locator("#endpoints").textContent(),"");
    await page.waitForFunction(()=>document.querySelector("#status").textContent==="Connected");
    const pickerCount = await page.evaluate(()=>window.pickerCalls);
    await page.locator("#echoBytes").fill("01 02");
    await page.evaluate(() => {
      const c = stick.command;
      const write = c.writeValueWithoutResponse;
      c.writeValueWithoutResponse = function() {
        c.writeValueWithoutResponse = write;
        return new Promise(() => {});
      };
    });
    await page.click("#echo");
    await page.waitForFunction(()=>document.querySelector("#events").textContent.includes("Bluetooth write timed out"));
    await page.waitForFunction(()=>document.querySelector("#status").textContent==="Connected");
    assert.equal(await page.evaluate(()=>window.pickerCalls),pickerCount);
    await page.click("#echo");
    await page.waitForFunction(()=>document.querySelector("#notice").textContent.includes("Echo sent"));
    await page.evaluate(() => {
      const original = window.fetch;
      window.audioOpens = 0;
      window.fetch = (url, init) => {
        if (String(url).endsWith("/music/outputs")) return Promise.resolve(Response.json([{id:"test",name:"Test speakers"}]));
        if (!String(url).endsWith("/music/stream")) return original(url, init);
        window.audioOpens++;
        return Promise.resolve(new Response(new ReadableStream({start(controller) {
          controller.enqueue(new TextEncoder().encode('{"level":0,"energy":0,"position":0,"tone":0.5,"beat":false}\n'));
          init.signal.addEventListener("abort",()=>controller.close(),{once:true});
        }})));
      };
    });
    await page.click("[data-pane=music]");
    await page.click("#musicToggle");
    await page.waitForFunction(()=>window.audioOpens===1);
    await page.evaluate(()=>window.drop());
    await page.waitForFunction(()=>window.audioOpens===2 && document.querySelector("#musicToggle").textContent==="Stop Music Sync");
    await page.evaluate(()=>window.drop());
    await page.getByRole("button",{name:"Cancel resume"}).click();
    await page.waitForFunction(()=>document.querySelector("#status").textContent==="Connected");
    assert.equal(await page.evaluate(()=>window.audioOpens),2);
    await page.click("[data-pane=pixels]");
    await page.getByText("Two-pixel Bluetooth prototype", {exact:true}).click();
    await page.click("#checkPixels");
    await page.waitForFunction(()=>document.querySelector("#pixelStatus").textContent.includes("unconfirmed"));
    assert(await page.locator("#pixelControls").isHidden());
    assert.deepEqual(await page.evaluate(()=>writes.at(-1)),[255,241]);
    await page.evaluate(()=>window.pixelSupport=true);
    await page.click("#checkPixels");
    await page.selectOption("#outerPixel","4");
    await page.selectOption("#innerPixel","7");
    await page.waitForFunction(()=>document.querySelector("#pixelStatus").textContent.includes("outer LED 4 and mirror LED 7"));
    assert.deepEqual(await page.evaluate(()=>writes.at(-1)),[255,241,4,7]);
    await page.click("[data-pane=sequence]");
    await page.click("#addStep"); await page.getByRole("button",{name:"Remove color 4"}).click();
    await page.selectOption("#stepTime","250");
    await page.evaluate(()=>window.writes=[]);
    await page.click("#playSequence");
    await page.waitForFunction(()=>window.writes.length>=3);
    await page.click("#stopSequence");
    await page.waitForFunction(()=>document.querySelector("#sequenceStatus").textContent.includes("stopped"));
    assert.deepEqual(await page.evaluate(()=>writes.slice(0,3).map(b=>b.slice(3,6))),[[255,107,107],[250,148,205],[153,173,255]]);
    assert(await page.evaluate(()=>writes.every(b=>[0x12,0xe6].includes(b[1]))));
    await page.selectOption("#stepTime","2000");
    await page.click("#playSequence");
    await page.getByLabel("Color 1",{exact:true}).fill("#123456");
    await page.waitForFunction(()=>writes.at(-1)?.slice(3,6).join(",")==="18,52,86");
    await page.click("[data-pane=lighting]");
    await page.selectOption("#lightMode","solid");
    await page.click("button[title=Mint]");
    await page.waitForFunction(()=>writes.at(-1)?.slice(3,6).join(",")==="138,230,175");
    await page.evaluate(()=>{
      for (const value of ["2","4","7"]) {
        const brightness = document.getElementById("brightness");
        brightness.value = value;
        brightness.dispatchEvent(new Event("input",{bubbles:true}));
      }
    });
    await page.waitForFunction(()=>writes.at(-1)?.at(-1)===7);
    await page.click("[data-pane=sequence]");
    await page.getByLabel("Color 1",{exact:true}).fill("#ff6b6b");
    await page.selectOption("#stepTime","250");
    await page.check("#saveSequence");
    await page.evaluate(()=>{window.writes=[];window.versionMinor=4;});
    await page.click("#playSequence");
    await page.waitForFunction(()=>document.querySelector("#notice").textContent.includes("v1.3"));
    assert.deepEqual(await page.evaluate(()=>writes.map(b=>b[1])),[0x18]);
    await page.evaluate(()=>{window.versionMinor=3;window.writes=[];});
    await page.click("#playSequence");
    await page.waitForFunction(()=>document.querySelector("#sequenceStatus").textContent.includes("acknowledged"));
    const savedPackets=await page.evaluate(()=>writes);
    assert.equal(savedPackets.filter(b=>b[1]===0xa5).length,154);
    assert.deepEqual(savedPackets.at(-1),[255,172,250,0,0,3,0,0,10]);
    require("node:fs").writeFileSync("work/sequence-packets.json",JSON.stringify(savedPackets));
    await page.click("#stopSequence");
    await page.evaluate(()=>window.writes=[]);
    await page.click("#playSequence");
    await page.waitForFunction(()=>document.querySelector("#sequenceStatus").textContent.includes("acknowledged"));
    assert.deepEqual(await page.evaluate(()=>writes.map(b=>b[1])),[0x18,0xa9,0xac]);
    await page.click("#stopSequence");
    await page.evaluate(()=>{window.writes=[];window.savedBytes.fill(0);window.rejectPage=2;});
    await page.click("#playSequence");
    await page.waitForFunction(()=>document.querySelector("#notice").textContent.includes("page 2"));
    assert(!await page.evaluate(()=>writes.some(b=>b[1]===0xac || (b[1]===0xa5 && b[3]===154))));
    await page.setViewportSize({width:375,height:820});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:"work/sequence-mobile.png",fullPage:true});
    await page.click("#pair"); await page.click("[data-pane=lighting]");
    await page.selectOption("#lightMode","solid"); await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:"work/controller-mobile.png",fullPage:true});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    await page.click("#pair");
    await page.waitForFunction(()=>document.querySelector("#status").textContent==="Connected");
    await page.reload();
    await page.waitForFunction(()=>document.querySelector("#status").textContent==="Connected");
    assert.deepEqual(await page.evaluate(()=>[window.pickerCalls,window.connectCalls,window.writes.length,sessionStorage.getItem("test.linkReleased")]),[0,1,0,"yes"]);
    const second=await page.context().newPage();
    await second.goto(base);
    await second.waitForFunction(()=>document.querySelector("#status").textContent==="In another Studio tab");
    await second.click("#pair");
    await second.waitForFunction(()=>document.querySelector("#notice").textContent.includes("Another Studio tab"));
    assert.equal(await second.evaluate(()=>window.connectCalls),0);
    await page.click("#pair");
    await second.click("#pair");
    await second.waitForFunction(()=>document.querySelector("#status").textContent==="Connected");
    await second.close();
    await page.reload();
    await page.waitForFunction(()=>document.querySelector("#pair").textContent.includes("Reconnect"));
    assert.equal(await page.evaluate(()=>window.connectCalls),0);
    await page.evaluate(()=>localStorage.setItem("test.noEnumeration","1"));
    await page.reload();
    await page.waitForFunction(()=>document.querySelector("#pair").textContent.includes("Reconnect"));
    await page.click("#pair");
    await page.waitForFunction(()=>document.querySelector("#status").textContent==="Connected");
    assert.deepEqual(await page.evaluate(()=>[window.pickerCalls,window.connectCalls,window.writes.length]),[1,1,0]);
    assert.deepEqual(errors,[]);
    console.log("Passed all 12 BLE opcodes and DFU, data writes, response reads and notifications, invalid input, disconnect, reconnect, mobile width and browser error checks.");
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
