import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "@playwright/test";
import { serve } from "../../voice/serve.mjs";

test("a three-partner room waits for consent and playback, cuts the queue and forgets ratings", { timeout: 90_000 }, async t => {
  const prior = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-only";
  t.after(() => {
    if (prior === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prior;
  });
  let keys = 0;
  const { server, url } = await serve({ port: 0, mint: async () => "ek_test" + ++keys });
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: "chrome", args: [
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required", "--disable-webgl",
  ] });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 390, height: 844 } });
  const errors = [], sessions = [], replies = [], commits = [], shares = [];
  const cut = Promise.withResolvers();
  let frames = 0;
  page.on("pageerror", error => errors.push(error.message));
  await page.routeWebSocket(/.*/, ws => {
    const send = event => ws.send(JSON.stringify(event));
    let voice;
    ws.onMessage(raw => {
      const msg = JSON.parse(raw);
      if (msg.type === "session.update") {
        voice = msg.session.audio.output.voice;
        sessions.push(voice);
        send({ type: "session.updated", session: msg.session });
      }
      if (msg.type === "input_audio_buffer.append") {
        const pcm = Buffer.from(msg.audio, "base64");
        if (pcm.length === 960 && pcm.some(x => x !== 0)) frames++;
      }
      if (msg.type === "input_audio_buffer.commit") commits.push(voice);
      if (msg.type === "conversation.item.create") shares.push([voice, msg.item.content[0].audio.length]);
      if (msg.type === "response.create") {
        replies.push(voice);
        const response = { id: "r" + replies.length, metadata: msg.response.metadata };
        send({ type: "response.created", response });
        send({ type: "response.output_audio.delta", item_id: response.id, response_id: response.id,
          delta: Buffer.alloc(9600, 3).toString("base64") });
        // Hold the second reply open until the user interrupts it.
        if (replies.length !== 2) send({ type: "response.done", response: {
          ...response, status: "completed", usage: { input_tokens: 32, output_tokens: 8, total_tokens: 40 }
        } });
      }
      if (msg.type === "response.cancel") cut.resolve(msg.response_id);
    });
    send({ type: "session.created" });
  });

  await page.goto(url);
  assert.match(await page.title(), /^Voice2Voice/);
  assert.equal(await page.locator("header .brand").innerText(), "Voice2Voice");
  assert.match(await page.locator(".intro").innerText(), /voice-to-voice AI wrapper/i);
  assert.equal(await page.locator("#modes button").count(), 8);
  assert.equal(await page.locator("#bots button").count(), 6);
  assert.match(await page.locator("#install").innerText(), /Rune and Blood/);
  const click = id => page.locator("#" + id).click();
  const title = name => page.locator("#live-title").filter({ hasText: name }).waitFor();
  await page.locator("#access").filter({ hasText: "Connected locally" }).waitFor();
  assert.equal(new URL(page.url()).hash, "");
  assert.equal(await page.locator("#modes button").count(), 8);
  assert.equal(await page.locator("#bots button").count(), 6);
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
  await click("quick-mic");
  await title("Say something");
  await page.waitForFunction(() => document.querySelector("#meter").value > 0);
  await click("end");
  await click("group");
  await page.locator('[data-bot="iris"]').click();
  await click("tune");
  await page.selectOption('[name="turns"]', "manual");
  await page.selectOption('[name="learning"]', "device");
  await page.selectOption('[name="mood"]', "report");
  await page.click('#settings-form [type="submit"]');
  await click("join");
  assert.match(await page.innerText("#status"), /Approve/);
  assert.equal(keys, 0);
  await page.check("#consent");
  await click("join");
  await title("Your turn");
  assert.equal(keys, 3);
  assert.deepEqual(sessions.sort(), ["cedar", "coral", "marin"]);
  await click("mute");
  await title("Muted");
  assert.equal(await page.locator("#turn").isDisabled(), true);
  assert.equal(frames, 0);
  await click("mute");
  async function say() {
    await click("turn");
    await title("Listening");
    await page.waitForFunction(() => document.querySelector("#meter").value > 0);
    await page.waitForTimeout(250);
    await click("turn");
  }
  await say();
  await title("Sol is speaking");
  assert.ok(frames > 0);
  assert.deepEqual(commits.sort(), sessions);
  assert.deepEqual(replies, ["marin", "cedar"]);
  await page.click("#turn-review summary");
  await page.selectOption("#mood-label","focused");
  assert.ok(await page.locator("#mood-form button").evaluate(button=>
    button.getBoundingClientRect().bottom<=button.closest("dialog").getBoundingClientRect().bottom));
  await page.click("#mood-form button");
  assert.match(await page.innerText("#mood-note"), /focused.*Self-report only/);
  assert.deepEqual(shares.sort(), [["cedar", 12800], ["coral", 12800]]);
  await click("rate-label");
  await click("yes");
  await click("cut");
  assert.equal(await cut.promise, "r2");
  await title("Your turn");
  await say();
  await title("Your turn");
  assert.deepEqual(replies, ["marin", "cedar", "cedar", "coral", "marin"]);
  assert.match(await page.innerText("#live-counts"), /2 turns · 4 replies played · 1 interrupted/);
  await click("end");
  await page.click("#room-usage summary");
  assert.match(await page.innerText("#usage-turns"), /2 turns · 4 replies played · 1 interrupted/);
  assert.match(await page.innerText("#usage-tokens"), /160 tokens reported .*4 of 5 requests/);
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
  assert.equal(await page.isChecked("#consent"), false);
  const saved = () => page.evaluate(() => localStorage.getItem("oi.room.v1"));
  assert.deepEqual(JSON.parse(await saved()).data.free_conversation.ratings.sol, [1, 0]);
  assert.doesNotMatch(await saved(),/focused|mood/);
  await page.evaluate(()=>{
    const key="oi.room.v1";
    const saved=JSON.parse(localStorage.getItem(key));
    saved.data.free_conversation.mood={calm:{count:3,center:[.2,.2,.1]}};
    localStorage.setItem(key,JSON.stringify(saved));
  });
  await page.reload();
  await click("tune");
  await page.click("details.data summary");
  await page.evaluate(()=>{
    const write=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value) {
      if (key!=="oi.room.v1") return write.call(this,key,value);
      Storage.prototype.setItem=write;
      throw new Error("Storage blocked");
    };
  });
  page.once("dialog", dialog => dialog.accept());
  await click("forget-mood");
  assert.match(await page.innerText("#settings-notice"),/Could not delete/);
  assert.match(await saved(),/calm/);
  page.once("dialog", dialog => dialog.accept());
  await click("forget-mood");
  assert.doesNotMatch(await saved(),/calm|mood/);
  assert.deepEqual(JSON.parse(await saved()).data.free_conversation.ratings.sol, [1,0]);
  page.once("dialog", dialog => dialog.accept());
  await click("forget");
  assert.equal(await saved(), null);
  assert.equal(await page.isVisible("#room-usage"), false);
  assert.deepEqual(errors, []);
});
