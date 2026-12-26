import fs from "node:fs";

const baseUrl = "http://127.0.0.1:4173";
const debugUrl = "http://127.0.0.1:9223";
const pages = ["index.html", "servicios.html", "portfolios.html", "metodo.html", "empresa.html", "contacto.html"];
const widths = [360, 390, 768, 1024, 1440];
const failures = [];
const exceptions = [];

const target = await fetch(`${debugUrl}/json/new?${encodeURIComponent("about:blank")}`, {method: "PUT"}).then((response) => response.json());
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, {once: true}); socket.addEventListener("error", reject, {once: true}); });
let sequence = 0;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const {resolve, reject} = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message)); else resolve(message.result || {});
  }
  if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
});

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, {resolve, reject});
    socket.send(JSON.stringify({id, method, params}));
  });
}
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function evaluate(expression, awaitPromise = false) {
  const result = await send("Runtime.evaluate", {expression, awaitPromise, returnByValue: true});
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}

await send("Page.enable");
await send("Runtime.enable");
await send("Log.enable");
fs.mkdirSync("/tmp/flamax-media-qa", {recursive: true});

for (const width of widths) {
  await send("Emulation.setDeviceMetricsOverride", {width, height: 900, deviceScaleFactor: 1, mobile: width < 600});
  for (const page of pages) {
    const response = await send("Page.navigate", {url: `${baseUrl}/${page}`});
    if (response.errorText) failures.push(`${width}px ${page}: navigation ${response.errorText}`);
    await pause(500);
    await evaluate(`(async()=>{for(let y=0;y<document.documentElement.scrollHeight;y+=700){scrollTo(0,y);await new Promise(r=>setTimeout(r,25));}scrollTo(0,0);await new Promise(r=>setTimeout(r,80));return true})()`, true);
    const result = await evaluate(`({
      overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > innerWidth + 1,
      h1: document.querySelectorAll('h1').length,
      brokenImages: [...document.images].filter(img => img.complete && !img.naturalWidth).map(img => img.src),
      cinematicTitles: document.querySelectorAll('.cinematic-title').length,
      titleLetters: document.querySelectorAll('.title-letter').length,
      labelledTitles: [...document.querySelectorAll('.cinematic-title')].every(title => Boolean(title.getAttribute('aria-label'))),
      lang: document.documentElement.lang
    })`);
    if (result.overflow) failures.push(`${width}px ${page}: horizontal overflow`);
    if (result.h1 !== 1) failures.push(`${width}px ${page}: expected one h1, got ${result.h1}`);
    if (result.brokenImages.length) failures.push(`${width}px ${page}: broken images ${result.brokenImages.join(", ")}`);
    if (!result.cinematicTitles || !result.titleLetters) failures.push(`${width}px ${page}: cinematic titles were not built`);
    if (!result.labelledTitles) failures.push(`${width}px ${page}: cinematic title lacks an accessible label`);
    if (result.lang !== "es") failures.push(`${width}px ${page}: unexpected initial language ${result.lang}`);
  }

  await send("Page.navigate", {url: `${baseUrl}/portfolios.html`});
  await pause(850);
  const columns = await evaluate(`getComputedStyle(document.querySelector('.portfolio-grid')).gridTemplateColumns.split(' ').length`);
  const expectedColumns = width <= 820 ? 2 : width <= 1100 ? 3 : 4;
  if (columns !== expectedColumns) failures.push(`${width}px portfolio: expected ${expectedColumns} columns, got ${columns}`);
  const modalOpened = await evaluate(`(document.querySelector('[data-project="metal-management"]').click(), document.getElementById('projectDialog').open)`);
  if (!modalOpened) failures.push(`${width}px portfolio: modal did not open`);
  await send("Input.dispatchKeyEvent", {type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27});
  await send("Input.dispatchKeyEvent", {type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27});
  await pause(100);
  if (await evaluate(`document.getElementById('projectDialog').open`)) failures.push(`${width}px portfolio: Escape did not close modal`);
  const languageResult = await evaluate(`(document.querySelector('[data-lang="en"]').click(), {lang:document.documentElement.lang,title:document.querySelector('h1').getAttribute('aria-label')})`);
  if (languageResult.lang !== "en" || !languageResult.title.includes("Solutions")) failures.push(`${width}px portfolio: English switch failed`);
  await evaluate(`document.querySelector('[data-lang="es"]').click()`);
  const shot = await send("Page.captureScreenshot", {format: "png", captureBeyondViewport: false});
  fs.writeFileSync(`/tmp/flamax-media-qa/portfolio-${width}.png`, Buffer.from(shot.data, "base64"));
}

await send("Emulation.setDeviceMetricsOverride", {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
await send("Page.navigate", {url: `${baseUrl}/index.html`});
await pause(5100);
let animationState = await evaluate(`({settled:document.querySelector('h1').classList.contains('is-settled'),visible:[...document.querySelectorAll('h1 .title-letter')].every(letter=>Number.parseFloat(getComputedStyle(letter).opacity)>.99),marquee:getComputedStyle(document.querySelector('.principle-track')).animationName,duration:getComputedStyle(document.querySelector('h1 .title-letter')).getPropertyValue('--letter-duration')})`);
if (!animationState.settled || !animationState.visible) failures.push("Title animation: initial mobile title did not settle legibly");
if (animationState.marquee !== "principle-marquee") failures.push("Yellow strip: continuous marquee animation missing");
const duration = Number.parseFloat(animationState.duration);
if (duration < 3 || duration > 4.5) failures.push(`Title animation: unexpected duration ${animationState.duration}`);
await evaluate(`document.documentElement.style.scrollBehavior='auto';scrollTo(0,document.querySelector('.principle-strip').offsetTop+innerHeight)`);
await pause(650);
if (!await evaluate(`document.querySelector('h1').classList.contains('title-chaos-ready')`)) failures.push("Title animation: title was not rearmed after leaving the viewport");
await evaluate(`scrollTo(0,0)`);
await pause(300);
if (!await evaluate(`document.querySelector('h1').classList.contains('title-chaos-animate')`)) failures.push("Title animation: title did not replay when re-entering the viewport");
await pause(5100);
if (!await evaluate(`document.querySelector('h1').classList.contains('is-settled')`)) failures.push("Title animation: replay did not settle");

await send("Emulation.setEmulatedMedia", {media: "screen", features: [{name: "prefers-reduced-motion", value: "reduce"}]});
await send("Page.navigate", {url: `${baseUrl}/index.html?reduced-motion=1`});
await pause(600);
const reducedState = await evaluate(`({settled:document.querySelector('h1').classList.contains('is-settled'),opacity:[...document.querySelectorAll('h1 .title-letter')].every(letter=>Number.parseFloat(getComputedStyle(letter).opacity)>.99),titleAnimation:getComputedStyle(document.querySelector('h1 .title-letter')).animationName,marqueeAnimation:getComputedStyle(document.querySelector('.principle-track')).animationName})`);
if (!reducedState.settled || !reducedState.opacity || reducedState.titleAnimation !== "none" || reducedState.marqueeAnimation !== "none") failures.push("Reduced motion: animations were not disabled cleanly");
await send("Emulation.setEmulatedMedia", {media: "screen", features: [{name: "prefers-reduced-motion", value: "no-preference"}]});

await send("Page.navigate", {url: `${baseUrl}/index.html`});
await pause(700);
const swScope = await evaluate(`navigator.serviceWorker.getRegistration().then(r=>r&&r.scope)`, true);
if (!swScope || !swScope.startsWith(baseUrl)) failures.push("PWA: service worker registration missing");
await send("Network.enable");
await send("Network.emulateNetworkConditions", {offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0});
await send("Page.navigate", {url: `${baseUrl}/servicios.html`});
await pause(500);
const offlineHeading = await evaluate(`document.querySelector('h1')?.getAttribute('aria-label') || document.querySelector('h1')?.textContent || ''`);
if (!offlineHeading.includes("Tecnología")) failures.push("PWA: cached navigation was not available offline");
await send("Network.emulateNetworkConditions", {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1});

socket.close();
if (exceptions.length) failures.push(`JavaScript exceptions: ${exceptions.join(" | ")}`);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`Browser QA passed for ${pages.length} pages at ${widths.join(", ")}px; recurring title animation, reduced motion, yellow marquee, portfolio modal, bilingual switch and service worker verified.`);
