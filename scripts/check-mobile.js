// Dependency-free real-browser smoke test using the same DevTools protocol as screenshots.js.
// CHROME=/path/to/chrome npm run check:mobile. Uses a fresh synthetic browser profile, never an installed ledger.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = 4218;
const debugPort = 9342;
const base = `http://127.0.0.1:${port}/after-bills/`;
const chromePath = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const profile = await mkdtemp(join(tmpdir(), 'after-bills-mobile-'));
const server = spawn(process.execPath, ['scripts/serve.js'], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
const chrome = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, ...((process.env.CHROME_FLAGS ?? '').split(' ').filter(Boolean)), 'about:blank'], { stdio: 'ignore' });
let socket;

try {
  for (let attempt = 0; attempt < 100 && !socket; attempt++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
      const page = targets.find(target => target.type === 'page');

      if (page) socket = new WebSocket(page.webSocketDebuggerUrl);
    } catch {
      // Wait for Chrome to start.
    }

    if (!socket) await wait(100);
  }

  assert(socket, 'Headless Chrome did not start.');
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });

  const requests = new Map();
  const errors = [];
  let id = 0;

  socket.onmessage = event => {
    const message = JSON.parse(event.data);

    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);

    if (requests.has(message.id)) {
      requests.get(message.id)(message);
      requests.delete(message.id);
    }
  };

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    requests.set(++id, message => message.error ? reject(Error(`${method}: ${message.error.message}`)) : resolve(message.result));
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });

    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);

    return result.result.value;
  };
  async function until(expression, description) {
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        const result = await evaluate(expression);

        if (result) return result;
      } catch {
        // A navigation can replace the JavaScript context while the condition is evaluated.
      }
      await wait(50);
    }
    const page = await evaluate("({url:location.href, title:document.title, heading:document.querySelector('#page-title')?.textContent})").catch(()=>null);
    throw Error(`Timed out: ${description}: ${JSON.stringify(page)}`);
  }
  const check = async (expression, description) => {
    assert(await evaluate(expression), description);
    console.log(`PASS ${description}`);
  };
  const tap = async expression => {
    const point = await evaluate(`(() => {
      const el = (${expression});
      if (!el) throw Error('Target not found');
      el.scrollIntoView({block:'nearest', inline:'nearest'});
      const rect = el.getBoundingClientRect();
      return {x:rect.left+rect.width/2, y:rect.top+rect.height/2};
    })()`);

    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await wait(120);
  };
  const scrollSheet = async (from, to, x = 180) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from }] });

    for (let i = 1; i <= 6; i++) {
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from + (to - from) * i / 6 }] });
      await wait(20);
    }

    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await wait(300);
  };

  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Page.navigate', { url: base + '#home' });
  await until("typeof document !== 'undefined' && !!document.querySelector('#add-transaction')", 'app shell');
  const store = "await import('/after-bills/src/js/state/store.js')";
  await until(`(async()=>Boolean((${store}).data.book))()`, 'book loaded');

  const demo = execFileSync(process.execPath, ['scripts/demo.js'], { encoding: 'utf8' });
  await evaluate(`(async()=>{ const {actions,ui} = ${store}; await actions.importBackup(${JSON.stringify(demo)}); ui.setupHidden=true; })()`);
  await check("matchMedia('(hover: none)').matches", '375px screen emulates touch without hover');

  // The outer dialog is stable; only its central region can scroll. Geometry checks are independent of sticky CSS.
  const fixedRegions = `(()=>{const d=document.querySelector('dialog[open]'),b=d.querySelector('.sheet-body'),h=d.querySelector('.sheet-header'),f=d.querySelector('.sheet-actions'); const y=b.scrollTop; const first=[h.getBoundingClientRect().top,f.getBoundingClientRect().top]; b.scrollTop=1e6; const last=[h.getBoundingClientRect().top,f.getBoundingClientRect().top]; const max=b.scrollTop; b.scrollTop=y; return max>0&&d.scrollTop===0&&first.every((v,i)=>Math.abs(v-last[i])<1)&&b.getBoundingClientRect().top>=h.getBoundingClientRect().bottom-1&&b.getBoundingClientRect().bottom<=f.getBoundingClientRect().top+1;})()`;
  // Decimal paste through the actual input and form, with no native system clipboard access.
  await tap("document.querySelector('#add-transaction')");
  await until("document.querySelector('#editor').open", 'transaction sheet');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 450, deviceScaleFactor: 2, mobile: true });
  await check(fixedRegions, 'transaction sheet header and footer remain fixed while central region scrolls');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 2, mobile: true });
  const tagMatch = (name, matched) => `(()=>{const b=[...document.querySelectorAll('#editor .tag-suggestion')].find(b=>b.textContent==='#${name}');const color=getComputedStyle(b).borderTopColor;return b.classList.contains('matched')===${matched}&&getComputedStyle(b).borderTopStyle==='dashed'&&((color===getComputedStyle(b).color)===${matched});})()`;
  const changeField = (selector, value) => evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await tap("document.querySelector('#editor input[name=kind][value=income]').parentElement");
  await until("document.querySelector('#editor .tag-suggestion.matched')?.textContent==='#Salary'", 'income contextual suggestions');
  await check(tagMatch('Salary',true), 'income tag has semantic accent and dashed border');
  await tap("document.querySelector('#editor input[name=kind][value=expense]').parentElement");
  await changeField('#editor select[name=repeat]', 'monthly');
  await until("!![...document.querySelectorAll('#editor .matched')].find(b=>b.textContent==='#Car')", 'recurring context ranks car');
  await check(tagMatch('Car',true),'recurring car tag accented');
  await changeField('#editor .tag-input', 'Groceries');
  await check(tagMatch('Groceries',false), 'non-recurring groceries remain neutral in recurring context');
  await changeField('#editor select[name=repeat]', '');
  await check(tagMatch('Groceries',true), 'expense-specific tag accent returns when repeat cleared');
  await changeField('#editor .tag-input', 'Car');
  await until("!![...document.querySelectorAll('#editor .tag-suggestion')].find(b=>b.textContent==='#Car')",'filter car suggestions');
  await tap("[...document.querySelectorAll('#editor .tag-suggestion')].find(b=>b.textContent==='#Car')");
  await until("!![...document.querySelectorAll('#editor .matched')].find(b=>b.textContent==='#Transport')", 'paired tags ranked and accented');
  await check(tagMatch('Transport',true),'paired tag retains dashed accent after tap');
  await changeField('#editor .tag-input', 'Salary');
  await until("!![...document.querySelectorAll('#editor .tag-suggestion')].find(b=>b.textContent==='#Salary')",'unrelated tag visible');
  await check(tagMatch('Salary',false),'unrelated tag remains neutral');
  await changeField('#editor .tag-input', 'Transport');
  await tap("document.querySelector('#editor .tag-chip button')");
  await until("document.querySelectorAll('#editor .tag-chip').length===0",'deselect prior tag');
  await check("!document.querySelector('#editor .tag-suggestion')?.getAttribute('aria-label').includes('selected tags')", 'deselection clears old pairing reason');
  await changeField('#editor .tag-input', '');
  await evaluate("document.querySelector('#editor input[name=kind][value=expense]').focus()");
  await send('Input.dispatchKeyEvent', {type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await send('Input.dispatchKeyEvent', {type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});
  await until("document.querySelector('#editor input[name=kind][value=income]').checked", 'keyboard switches type');
  await check(tagMatch('Salary',true), 'keyboard type selection also updates semantic accent');
  await tap("document.querySelector('#editor input[name=kind][value=expense]').parentElement");
  await changeField('#description-input', 'Car EMI');
  await check("!![...document.querySelectorAll('#editor .matched')].find(b=>b.textContent==='#EMI'&&b.getAttribute('aria-label').includes('description'))", 'description context remains accented');
  await changeField('#description-input', '');
  const amount = "document.querySelector('#editor input[name=amount]')";
  const paste = text => evaluate(`(()=>{const input=${amount}; const data=new DataTransfer(); data.setData('text/plain',${JSON.stringify(text)}); input.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data})); return input.value;})()`);
  assert.equal(await paste('12.3'), '12.30');
  assert.equal(await paste('0,7'), '0.70');
  assert.equal(await paste('1.234'), '0.70');
  await check(`!${amount}.validity.valid`, 'overprecision paste cannot be silently saved');
  assert.equal(await paste('12.3'), '12.30');
  await check(`${amount}.validity.valid`, 'valid paste clears previous validation error');

  // Digit-by-digit input still has the bank entry behavior.
  await evaluate(`${amount}.focus(); ${amount}.value='';`);
  for (const digit of '4820') await send('Input.insertText', { text: digit });
  await check(`${amount}.value === '48.20'`, 'digit entry still fills cents from the right');
  assert.equal(await paste('$12'), '12.00');
  assert.equal(await paste('12.3'), '12.30');
  await evaluate(`${amount}.value='12.300.7'; ${amount}.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste',data:'0.7'}))`);
  await check(`${amount}.value==='0.70'`, 'input-only paste uses inserted data instead of the combined field');
  await evaluate(`${amount}.value='48.20'; ${amount}.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'})); ${amount}.setSelectionRange(0,2); ${amount}.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,inputType:'insertFromPaste'})); ${amount}.value='12.3.20'; ${amount}.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste'}))`);
  await check(`${amount}.value==='12.30'`, 'input-only paste with no data recovers the actual inserted text from the previous selection');
  await evaluate(`${amount}.value='12.309'; ${amount}.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste'}))`);
  await check(`${amount}.value==='12.30' && !${amount}.validity.valid`, 'unrecoverable paste restores previous amount and cannot save');
  assert.equal(await paste('12.3'), '12.30');
  await evaluate(`${amount}.focus(); ${amount}.setSelectionRange(0,2)`);
  assert.equal(await paste('1.234'), '12.30');
  await check(`${amount}.selectionStart===0 && ${amount}.selectionEnd===2`, 'rejected clipboard paste preserves the selection');
  assert.equal(await paste('12.3'), '12.30');

  await tap("document.querySelector('#description-input')");
  await until("!document.querySelector('#description-options').hidden", 'description suggestions');
  await check("document.querySelector('#description-options').children.length <= 3", 'description offers at most three choices');
  await check("getComputedStyle(document.querySelector('#description-options')).position==='static'", 'mobile descriptions no longer overlay other fields');
  await tap("document.querySelector('#description-options li')");
  await check("document.querySelector('#description-options').hidden && document.activeElement.id!=='description-input'", 'choosing a description closes list and releases touch editing focus');
  await check("document.querySelector('#editor .tag-suggestions').children.length <= 4", 'tag suggestions limited to four');
  await send('DOM.enable');
  await send('CSS.enable');
  const hoverRoot = (await send('DOM.getDocument')).root;
  const tagSelector = '#editor .tag-suggestions button';
  const { nodeId: tagNode } = await send('DOM.querySelector', { nodeId: hoverRoot.nodeId, selector: tagSelector });
  const tagColor = await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(tagSelector)})).backgroundColor`);
  await send('CSS.forcePseudoState', { nodeId: tagNode, forcedPseudoClasses: ['hover'] });
  assert.equal(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(tagSelector)})).backgroundColor`), tagColor);
  console.log('PASS sticky hover cannot color a suggested tag on touch');
  await send('CSS.forcePseudoState', { nodeId: tagNode, forcedPseudoClasses: [] });
  const initialTags = await evaluate("document.querySelector('#editor .tag-chips').children.length");
  await tap("document.querySelector('#editor .tag-suggestions button')");
  await until(`document.querySelector('#editor .tag-chips').children.length===${initialTags + 1}`, 'tag selected');
  await check("document.activeElement!==document.querySelector('#editor .tag-input')", 'tapping a suggested tag does not reopen input keyboard');

  // Simulate a keyboard reducing only the visual viewport. This exercises the real layout code,
  // but does not claim that iOS itself emitted these events or that a physical keyboard was tested.
  await evaluate("document.querySelector('#editor .tag-input').focus({preventScroll:true});document.querySelector('#editor .sheet-body').scrollTop=0");
  await evaluate(`(()=>{ const viewport=window.visualViewport; Object.defineProperties(viewport,{height:{configurable:true,get:()=>330},offsetTop:{configurable:true,get:()=>0}}); viewport.dispatchEvent(new Event('resize')); })()`);
  await until("document.querySelector('#editor').hasAttribute('data-keyboard')", 'visual viewport applied');
  await check("document.querySelector('#editor').getBoundingClientRect().bottom <= 331", 'sheet fits within reduced visual viewport');
  await check(fixedRegions, 'keyboard preserves visible header and footer while the central body scrolls');
  await check("(()=>{const a=document.activeElement.getBoundingClientRect(),b=document.querySelector('#editor .sheet-body').getBoundingClientRect();return a.top>=b.top&&a.bottom<=b.bottom})()", 'keyboard focuses lower field inside central body rather than moving title');
  await evaluate('document.activeElement.blur()');
  await evaluate("delete visualViewport.height; delete visualViewport.offsetTop; visualViewport.dispatchEvent(new Event('resize'))");
  await until("!document.querySelector('#editor').hasAttribute('data-keyboard')", 'viewport restored');
  await evaluate("Object.defineProperties(visualViewport,{height:{configurable:true,get:()=>330},scale:{configurable:true,get:()=>1.4}});visualViewport.dispatchEvent(new Event('resize'))");
  await wait(100);
  await check("!document.querySelector('#editor').hasAttribute('data-keyboard')", 'pinched visual viewport is not treated as a keyboard');
  await evaluate("delete visualViewport.height;delete visualViewport.scale;visualViewport.dispatchEvent(new Event('resize'))");
  const count = await evaluate(`(async()=> (${store}).data.book.transactions.length)()`);
  await tap("document.querySelector('#save-editor')");
  await until(`(async()=> (${store}).data.book.transactions.length===${count+1})()`, 'edited amount saved');
  await check(`(async()=> (${store}).data.book.transactions.some(t=>t.amount===1230 && !t.id.startsWith('demo-')))()`, 'pasted $12.30 stored as exactly 1230 minor units');
  await until("!document.documentElement.classList.contains('sheet-open')", 'editor released scroll lock');

  // Reorder tabs, save, cancel a second edit, retain selected chart and persisted order.
  await evaluate("location.hash='#charts'");
  await until("!!document.querySelector('.chart-order') && document.querySelectorAll('.chart-choices label').length>=3", 'charts page');
  const original = await evaluate(`(async()=> (${store}).data.book.charts.map(c=>c.id))()`);
  await tap("document.querySelectorAll('.chart-choices label')[1]");
  const selected = await evaluate(`(async()=> (${store}).ui.chartShownId)()`);
  await tap("document.querySelector('.chart-order')");
  await until("!!document.querySelector('.chart-order-list')?.closest('dialog[open]')", 'chart order sheet');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 380, deviceScaleFactor: 2, mobile: true });
  await check(fixedRegions, 'chart order header and footer fixed on short viewport');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 2, mobile: true });
  await tap("document.querySelector('.chart-order-list li:last-child button:first-of-type')");
  const reordered = [...original];

  [reordered[reordered.length-2], reordered[reordered.length-1]] = [reordered.at(-1), reordered.at(-2)];
  await tap("document.querySelector('.chart-order-list').closest('form').querySelector('button[type=submit]')");
  await until(`(async()=> JSON.stringify((${store}).data.book.charts.map(c=>c.id))===${JSON.stringify(JSON.stringify(reordered))})()`, 'new chart order persisted');
  await check(`(async()=> (${store}).ui.chartShownId===${JSON.stringify(selected)})()`, 'chart selection survives reorder');
  await check(`JSON.stringify([...document.querySelectorAll('.chart-choices input')].map(el=>el.value))===${JSON.stringify(JSON.stringify(reordered))}`, 'visible tabs follow saved order');
  await tap("document.querySelector('.chart-order')");
  await tap("document.querySelector('.chart-order-list li:last-child button:first-of-type')");
  await tap("document.querySelector('.chart-order-list').closest('form').querySelector('.sheet-actions .secondary')");
  await check(`(async()=> JSON.stringify((${store}).data.book.charts.map(c=>c.id))===${JSON.stringify(JSON.stringify(reordered))})()`, 'Cancel leaves chart order untouched');
  await until("!document.documentElement.classList.contains('sheet-open')", 'order sheet released scroll lock');

  // Keyboard reorder: the moved row stays focused, even when its former Up control becomes disabled.
  await tap("document.querySelector('.chart-order')");
  const movedName = await evaluate("document.querySelector('.chart-order-list li:nth-child(2) .chart-picked-name').textContent");
  await evaluate("document.querySelector('.chart-order-list li:nth-child(2) button:first-of-type').focus()");
  await check(`document.activeElement.getAttribute('aria-label')===${JSON.stringify('Move '+movedName+' up')}`, 'keyboard can focus reorder control');
  await send('Input.dispatchKeyEvent', {type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32,text:' '});
  await send('Input.dispatchKeyEvent', {type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
  await until(`document.querySelector('.chart-order-list li:first-child .chart-picked-name').textContent===${JSON.stringify(movedName)}`, 'keyboard moved a chart');
  await check(`document.activeElement.getAttribute('aria-label')===${JSON.stringify('Move '+movedName+' down')}`, 'keyboard focus follows the moved row to its enabled action');

  // A different order committed while this draft is open must not be overwritten.
  const concurrent = [...reordered].reverse();
  await evaluate(`(async()=>{await (${store}).actions.reorderCharts(${JSON.stringify(concurrent)},${JSON.stringify(reordered)})})()`);
  await tap("document.querySelector('.chart-order-list').closest('form').querySelector('button[type=submit]')");
  await until("!!document.querySelector('.chart-order-list')?.closest('dialog[open]') && document.querySelector('.chart-order-list').closest('form').querySelector('[role=alert]').textContent.includes('charts changed')", 'stale order rejected');
  await check(`(async()=>JSON.stringify((${store}).data.book.charts.map(c=>c.id))===${JSON.stringify(JSON.stringify(concurrent))})()`, 'stale order cannot clobber another saved order');
  const backedOrder = await evaluate(`(async()=>JSON.parse(await (${store}).actions.exportBackup()).book.charts.map(c=>c.id))()`);
  assert.deepEqual(backedOrder, concurrent);
  console.log('PASS backup keeps chart order');
  await tap("document.querySelector('.chart-order-list').closest('form').querySelector('.sheet-actions .secondary')");
  await evaluate(`(async()=>{await (${store}).actions.reorderCharts(${JSON.stringify(reordered)},${JSON.stringify(concurrent)})})()`);
  await until("!document.documentElement.classList.contains('sheet-open')", 'stale order sheet released lock');

  // Direct horizontal grips reorder without hijacking label taps/swipes.
  const touchDrag = async (from, to, { cancel = false, mouse = false, hold = 0, press = 0 } = {}) => {
    if (mouse) await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...from });
    else await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });

    if (press) await wait(press);
    for (let i = 1; i <= 8; i++) {
      const point = { x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8 };
      if (mouse) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, ...point });
      else await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
      await wait(25);
    }
    if (hold) await wait(hold);

    if (mouse) await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...to });
    else await send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
    await wait(180);
  };
  const points = async (list, horizontal = false, from = 0, to = 1) => evaluate(`(()=>{const l=document.querySelector(${JSON.stringify(list)}); const a=l.children[${from}],b=l.children[${to}];a.scrollIntoView({block:'center',inline:'nearest'});const grip=(a.querySelector('.chart-drag-grip')??a).getBoundingClientRect(),target=b.getBoundingClientRect();return [{x:grip.left+grip.width/2,y:grip.top+grip.height/2},${horizontal ? '{x:a.offsetLeft<b.offsetLeft?target.right-4:target.left+4,y:target.top+target.height/2}' : '{x:target.left+20,y:target.bottom-4}'}]})()`);
  const orderKeys = selector => evaluate(`[...document.querySelector(${JSON.stringify(selector)}).children].map(row=>row.dataset.orderKey)`);
  const movedFirst = values => [values[1], values[0], ...values.slice(2)];

  await evaluate("document.querySelector('.chart-strip').scrollLeft=0");
  // A non-grip horizontal gesture is ordinary tab scrolling, not reordering.
  const swipe = await evaluate("(()=>{const r=document.querySelector('.chart-strip').getBoundingClientRect();return [{x:r.right-8,y:r.top+20},{x:r.left+8,y:r.top+20}]})()");
  await touchDrag(...swipe);
  await check("document.querySelector('.chart-strip').scrollLeft>20", 'tab label swipe still scrolls horizontally');
  assert.deepEqual(await orderKeys('.chart-choices'), reordered);
  await wait(850); // Native fling must end before beginning a stationary hold.
  await evaluate("document.querySelector('.chart-strip').scrollLeft=0");
  const edgeTab = await evaluate("(()=>{const strip=document.querySelector('.chart-strip'),r=strip.getBoundingClientRect(),g=strip.querySelector('.chart-choices label').getBoundingClientRect();return [{x:g.left+g.width/2,y:g.top+g.height/2},{x:r.right-4,y:g.top+g.height/2}]})()");
  await touchDrag(...edgeTab,{press:450,hold:650,cancel:true});
  await check("document.querySelector('.chart-strip').scrollLeft>20", 'held tab edge autoscrolls horizontal strip');
  assert.deepEqual(await orderKeys('.chart-choices'), reordered);
  await evaluate("document.querySelector('.chart-strip').scrollLeft=0");
  const heldStill = await evaluate("(()=>{const e=document.querySelector('.chart-choices label');const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[heldStill]});
  await wait(450);
  await check("document.querySelector('.chart-choices').hasAttribute('data-dragging')", 'stationary long press visibly arms tab drag');
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await wait(180);
  assert.deepEqual(await orderKeys('.chart-choices'),reordered);
  await check(`(async()=> (${store}).ui.chartShownId===${JSON.stringify(selected)})()`, 'long press without movement does not select or reorder');
  const tabPoints = await points('.chart-choices', true);
  await touchDrag(...tabPoints,{press:450});
  const directTabOrder = movedFirst(reordered);
  await until(`(async()=> JSON.stringify((${store}).data.book.charts.map(c=>c.id))===${JSON.stringify(JSON.stringify(directTabOrder))})()`, 'direct chart tab drag committed');
  await check(`(async()=> (${store}).ui.chartShownId===${JSON.stringify(selected)})()`, 'direct tab drag preserves selected chart');
  // Drag the last tab toward the earlier one after scrolling the strip to its far edge.
  const lastToEarlier = await points('.chart-choices',true,reordered.length-1,reordered.length-2);
  await touchDrag(...lastToEarlier,{press:450});
  const reverseDrop = [...directTabOrder];
  reverseDrop.splice(reverseDrop.length-2,0,reverseDrop.pop());
  await until(`(async()=>JSON.stringify((${store}).data.book.charts.map(c=>c.id))===${JSON.stringify(JSON.stringify(reverseDrop))})()`,'last tab moves left from scrolled strip');
  console.log('PASS last tab moves left from scrolled strip');
  await evaluate(`(async()=>await (${store}).actions.reorderCharts(${JSON.stringify(reordered)},${JSON.stringify(reverseDrop)}))()`);
  await wait(200);
  await tap("document.querySelector('.chart-order')");
  await until("!!document.querySelector('dialog[open] .chart-order-list')", 'open drag order sheet');
  const sheetList = 'dialog[open] .chart-order-list';
  const beforeSheet = await orderKeys(sheetList);
  const orderPoints = await points(sheetList);
  await touchDrag(...orderPoints, { cancel:true });
  assert.deepEqual(await orderKeys(sheetList), beforeSheet);
  await check("!document.querySelector('dialog[open] [data-dragging],dialog[open] [data-drop]')", 'cancelled chart sheet drag clears preview and keeps order');
  await touchDrag(...orderPoints);
  assert.deepEqual(await orderKeys(sheetList), movedFirst(beforeSheet));
  console.log('PASS chart order sheet touch drag rearranges rows');
  await tap("document.querySelector('dialog[open] .sheet-actions .secondary')");
  await until("!document.querySelector('dialog[open]')", 'cancel dragged chart order');
  await check(`(async()=> JSON.stringify((${store}).data.book.charts.map(c=>c.id))===${JSON.stringify(JSON.stringify(reordered))})()`, 'discarded drag does not change chart tab order');

  // Chart row dragging and the editor operate on one display order.
  await tap("document.querySelector('.chart-choices label')");
  await until("document.querySelectorAll('.chart-rows li').length>3", 'several display rows');
  const legendBefore = await orderKeys('.chart-rows');
  const priorChart = await evaluate(`(async()=>{const {data,ui}=${store};return data.book.charts.find(c=>c.id===ui.chartShownId)})()`);
  const totalBefore = await evaluate("document.querySelector('.donut-hole strong').textContent");
  const rowAmounts = await evaluate("JSON.stringify([...document.querySelectorAll('.chart-rows li')].map(li=>[li.dataset.orderKey,li.row.amount,li.row.color,li.row.share]).sort())");
  const legendPoints = await points('.chart-rows');
  await touchDrag(...legendPoints);
  await until(`(async()=>{const {data,ui}=${store};const tags=data.book.charts.find(c=>c.id===ui.chartShownId).tags.map(t=>'t:'+t.toLowerCase());return tags.indexOf(${JSON.stringify(legendBefore[1])})<tags.indexOf(${JSON.stringify(legendBefore[0])})})()`, 'legend drag updates tag order');
  await check(`document.querySelector('.donut-hole strong').textContent===${JSON.stringify(totalBefore)}`, 'legend reorder preserves total spending');
  await check(`JSON.stringify([...document.querySelectorAll('.chart-rows li')].map(li=>[li.dataset.orderKey,li.row.amount,li.row.color,li.row.share]).sort())===${JSON.stringify(rowAmounts)}`, 'reorder preserves row amounts, shares and stable colors');
  const changedChart = await evaluate(`(async()=>{const {data,ui}=${store};return data.book.charts.find(c=>c.id===ui.chartShownId)})()`);
  await check("!document.querySelector('[data-onclick=orderRows]')", 'no duplicate Order rows sheet');
  const legendMoved = await orderKeys('.chart-rows');
  for (const mode of ['bars','pace','share']) {
    await evaluate(`(async()=>{const {ui}=${store};ui.chartView=${JSON.stringify(mode)}})()`);
    assert.deepEqual(await orderKeys('.chart-rows'), legendMoved);
  }
  console.log('PASS chart modes share display order');
  const mixedAmount = await evaluate("document.querySelector('.chart-rows li[data-order-key=mixed]').row.amount");
  for (const mode of ['share','pace','bars']) {
    await evaluate(`(async()=>{const {ui}=${store};ui.chartView=${JSON.stringify(mode)}})()`);
    await evaluate("document.querySelector('.chart-rows li[data-order-key=mixed] button').scrollIntoView({block:'center'})");
    await wait(150);
    await tap("document.querySelector('.chart-rows li[data-order-key=mixed] button')");
    await until("location.hash==='#transactions' && !!document.querySelector('#transactions-results')", 'Mixed drilldown opens Transactions');
    await check(`(async()=>{const {ui}=${store};return ui.chartRow.key==='mixed' && ui.groups.flatMap(g=>g.days.flatMap(d=>d.rows)).reduce((sum,row)=>sum+row.record.amount,0)===${mixedAmount}})()`, 'Mixed drilldown sums exactly to its chart row');
    await check("document.querySelector('[data-hidden=noMixedHint]')?.hidden===false", 'Mixed drilldown explains matching tags');
    await evaluate("location.hash='#charts'");
    await until("!!document.querySelector('.chart-rows li[data-order-key=mixed]')", 'return to chart');
  }
  await evaluate(`(async()=>{const {ui}=${store};ui.chartView='share'})()`);

  await tap("document.querySelector('[data-onclick=editChart]')");
  await until("!!document.querySelector('dialog[open] #chart-sheet-title')", 'edit chart shares order');
  assert.deepEqual((await orderKeys('dialog[open] .chart-picked')),changedChart.tags.map(t=>t.toLowerCase()));
  await tap("document.querySelector('dialog[open] .sheet-actions .secondary')");
  console.log('PASS chart editor reflects direct legend reorder');
  // Long chart edit: lock the underlying page and scroll the actual dialog.
  await tap("document.querySelector('.chart-choices label')");
  await evaluate("document.querySelector('[data-onclick=editChart]').scrollIntoView({block:'center'})");
  const prior = await evaluate('window.scrollY');
  await tap("document.querySelector('[data-onclick=editChart]')");
  await until("!!document.querySelector('dialog[open] #chart-sheet-title')", 'chart editor');
  const pickedList = 'dialog[open] .chart-picked';
  const pickedBefore = await orderKeys(pickedList);
  const pickedPoints = await points(pickedList);
  await touchDrag(...pickedPoints);
  assert.deepEqual(await orderKeys(pickedList), movedFirst(pickedBefore));
  console.log('PASS chart tag-order drag works with touch');
  await tap("document.querySelector('dialog[open] .sheet-actions .secondary')");
  await until("!document.querySelector('dialog[open]')", 'discard priority drag');
  await tap("document.querySelector('[data-onclick=editChart]')");
  await until("!!document.querySelector('dialog[open] #chart-sheet-title')", 'reopen priority');
  assert.deepEqual(await orderKeys(pickedList), pickedBefore);
  console.log('PASS cancelled chart order draft is unchanged on reopen');
  // A long chart list autoscrolls at the body edge without scrolling the frozen document.
  const dragStart = await evaluate("(()=>{const l=document.querySelector('dialog[open] .chart-picked');l.firstElementChild.scrollIntoView({block:'center'});const g=l.firstElementChild.querySelector('.chart-drag-grip').getBoundingClientRect(),b=l.closest('.sheet-body');return {from:{x:g.left+g.width/2,y:g.top+g.height/2},to:{x:g.left+g.width/2,y:b.getBoundingClientRect().bottom-8},before:b.scrollTop}})()");
  await touchDrag(dragStart.from,dragStart.to,{hold:750,cancel:true});
  await check(`document.querySelector('dialog[open] .sheet-body').scrollTop>${dragStart.before+20} && window.scrollY===0`, 'drag near bottom autoscrolls only central body');
  assert.deepEqual(await orderKeys(pickedList), pickedBefore);
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  const mousePoints = await points(pickedList);
  await touchDrag(...mousePoints,{mouse:true});
  assert.deepEqual(await orderKeys(pickedList), movedFirst(pickedBefore));
  console.log('PASS mouse drag uses same chart order controller');
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await tap("document.querySelector('dialog[open] button[type=submit]')");
  await until(`(async()=> {const {data,ui}=${store};return JSON.stringify(data.book.charts.find(c=>c.id===ui.chartShownId).tags.map(tag=>tag.toLocaleLowerCase()))===${JSON.stringify(JSON.stringify(movedFirst(pickedBefore)))}})()`,'dragged tag order saved');
  await until("!document.querySelector('dialog[open]')", 'priority save closed editor');
  console.log('PASS chart editor drag persists display order when explicitly saved');
  await evaluate(`(async()=>await (${store}).actions.saveChart(${JSON.stringify(priorChart)}))()`);
  await wait(200);
  await tap("document.querySelector('[data-onclick=editChart]')");
  await until("!!document.querySelector('dialog[open] #chart-sheet-title')", 'reopen editor after drag');
  await check("document.documentElement.classList.contains('sheet-open') && getComputedStyle(document.body).position==='fixed'", 'modal freezes underlying document');
  await tap("document.querySelector('dialog[open] .chart-advanced > summary')");
  await tap("document.querySelector('dialog[open] .chart-advanced .tag-add > summary')");
  await until("!!document.querySelector('dialog[open] .chart-advanced .tag-add[open]')", 'touch Add tag menu opened');
  await check("document.activeElement!==document.querySelector('dialog[open] .chart-advanced .tag-add[open] input')", 'touch Add tag does not focus search');
  await tap("document.querySelector('dialog[open] .chart-advanced .tag-add[open] > summary')");
  await evaluate("document.querySelector('dialog[open] .chart-advanced .tag-add > summary').focus()");
  await send('Input.dispatchKeyEvent', {type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32,text:' '});
  await send('Input.dispatchKeyEvent', {type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
  await until("document.activeElement===document.querySelector('dialog[open] .chart-advanced .tag-add[open] input')", 'keyboard Add tag moves focus to search');
  console.log('PASS keyboard Add tag focuses search');
  await evaluate("document.activeElement.blur();document.querySelector('dialog[open] .chart-advanced').open=false;document.querySelector('dialog[open] .sheet-body').scrollTop=0");
  const rect = await evaluate("(()=>{const d=document.querySelector('dialog[open] .sheet-body'); const r=d.getBoundingClientRect(); return {top:r.top,bottom:r.bottom,scroll:d.scrollHeight-d.clientHeight};})()");
  await check(fixedRegions, 'chart header and footer remain fixed during central scroll');
  assert(rect.scroll > 100, 'a long chart can scroll');
  const start = Math.min(rect.bottom - 30, 530);
  const end = Math.max(rect.top + 30, 120);
  await scrollSheet(start, end);
  await check("document.querySelector('dialog[open] .sheet-body').scrollTop > 10", 'vertical touch gesture scrolls the chart body');
  await check("window.scrollY===0", 'vertical gesture cannot scroll the frozen background');
  await evaluate("document.querySelector('dialog[open] .sheet-body').scrollTop=1e6");
  await scrollSheet(start, end);
  await check("window.scrollY===0", 'scrolling at the sheet edge cannot pan the underlying page');
  await tap("document.querySelector('dialog[open] .sheet-actions .secondary')");
  await until("!document.documentElement.classList.contains('sheet-open')", 'chart editor released lock');
  assert(Math.abs(await evaluate('window.scrollY') - prior) < 3, 'background scroll restored');
  console.log('PASS background scroll restored');
  await check(`(async()=>{const {showSheet,disposeSheet}=await import('/after-bills/src/js/ui/components.js');const first=document.createElement('dialog'),second=document.createElement('dialog'); first.className=second.className='sheet';document.body.append(first,second);showSheet(first);showSheet(second);disposeSheet(second);const retained=document.documentElement.classList.contains('sheet-open')&&first.open;disposeSheet(first);const cleared=!document.documentElement.classList.contains('sheet-open');first.remove();second.remove();return retained&&cleared})()`, 'nested sheets keep the scroll lock until the last is disposed');

  // Real mouse events on a desktop viewport, not a synthetic pointer event in a mobile form.
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 800, deviceScaleFactor: 1, mobile: false });
  await evaluate("document.querySelector('.chart-strip').scrollLeft=0");
  const desktopTabPoints = await points('.chart-choices', true);
  await touchDrag(...desktopTabPoints,{mouse:true,press:450});
  await until(`(async()=>JSON.stringify((${store}).data.book.charts.map(c=>c.id))===${JSON.stringify(JSON.stringify(movedFirst(reordered)))})()`,'desktop mouse direct tab drop');
  await evaluate(`(async()=>await (${store}).actions.reorderCharts(${JSON.stringify(reordered)},${JSON.stringify(movedFirst(reordered))}))()`);
  await wait(200);
  console.log('PASS desktop mouse directly reorders chart tabs');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

  // Filters have multiple groups: on a short viewport they must all remain reachable in the body.
  await evaluate("location.hash='#transactions'");
  await until("!!document.querySelector('.filter-toggle')", 'filters available');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 400, deviceScaleFactor: 2, mobile: true });
  await tap("document.querySelector('.filter-toggle')");
  await until("document.querySelector('#transactions-filters').open", 'filter sheet open');
  await check(fixedRegions, 'filter header and footer stay fixed on short viewport');
  await tap("document.querySelector('#transactions-filters .sheet-header button')");
  await until("!document.documentElement.classList.contains('sheet-open')", 'filter sheet released lock');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 2, mobile: true });

  // Emulate persistent hover from a touch tap and verify cosmetic hover is suppressed, while keyboard focus remains.
  await send('DOM.enable');
  await send('CSS.enable');
  const { root } = await send('DOM.getDocument');
  const inactiveNav = '#nav-test';
  await evaluate("document.querySelector('.nav-link:not([aria-current])').id='nav-test'");
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: inactiveNav });
  const navColor = await evaluate("getComputedStyle(document.querySelector('#nav-test')).backgroundColor");
  await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#nav-test')).backgroundColor"), navColor);
  console.log('PASS sticky hover cannot color an inactive nav item on touch');
  await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });

  await evaluate("location.hash='#recurring'");
  await until("!!document.querySelector('.settle-tile:not([hidden])')", 'recurring unpaid records');

  await tap("document.querySelector('.settle-tile:not([hidden])').closest('li').querySelector('.transaction-control')");
  await until("document.querySelector('#editor').open && !!document.querySelector('#editor .schedule-card button')", 'pending recurring date editor');
  const priorEditAmount = await evaluate(`${amount}.value`);
  assert.equal(await paste('1.234'), priorEditAmount);
  await check(`!${amount}.validity.valid`, 'rejected paste in recurring editor');
  await tap("document.querySelector('#editor .schedule-card button')");
  await wait(250);
  await check(`document.querySelector('#editor').open && !${amount}.validity.valid`, 'Mark paid must not save the retained amount after a rejected paste');
  await tap("document.querySelector('#close-editor')");
  await until("!document.querySelector('#editor').open", 'pending editor closed');
  const target = await evaluate("(()=>{const row=document.querySelector('.settle-tile:not([hidden])').closest('li').row; return (row.occurrence??row.record).id;})()");
  await tap("document.querySelector('.settle-tile:not([hidden])')");
  await until(`(async()=> (${store}).data.book.transactions.some(t=>t.id===${JSON.stringify(target)} && !!t.settledOn))()`, 'intended recurring date settled');
  await until("!document.querySelector('.pending-row.settling')", 'no transient check stuck on the next recurring row');
  await check("!document.querySelector('.pending-row.settling')", 'recurring tap feedback is released');
  await until("!!document.querySelector('.settle-tile:not([hidden]) .settle-mark')", 'remaining recurring record');
  const recurringRoot = (await send('DOM.getDocument')).root;
  const { nodeId: nextMark } = await send('DOM.querySelector', { nodeId: recurringRoot.nodeId, selector: '.settle-tile:not([hidden])' });
  const markColor = await evaluate("getComputedStyle(document.querySelector('.settle-tile:not([hidden]) .settle-mark')).backgroundColor");
  await send('CSS.forcePseudoState', { nodeId: nextMark, forcedPseudoClasses: ['hover', 'focus-visible'] });
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.settle-tile:not([hidden]) .settle-mark')).backgroundColor"), markColor);
  console.log('PASS next recurring check remains unfilled even when hovered or keyboard-focused');
  await send('CSS.forcePseudoState', { nodeId: nextMark, forcedPseudoClasses: [] });

  // With animation enabled, a concurrent write may advance the keyed recurring row before its delayed click finishes.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const raced = await evaluate(`(async()=>{const {actions,data,ui}=${store};const button=document.querySelector('.settle-tile:not([hidden])');const row=button.closest('li').row;const record=row.occurrence??row.record;button.click();await actions.settleTransaction({id:record.id,expectedVersion:record.version,currency:data.book.settings.currency,amount:record.amount,date:ui.today});return {id:record.id,seriesId:record.seriesId,amount:record.amount}})()`);
  assert(raced.seriesId, 'recurring race fixture has a schedule');
  const advanced = await until(`(()=>{const row=[...document.querySelectorAll('.schedule-row')].find(el=>el.row?.record.id===${JSON.stringify(raced.seriesId)});return row?.row.occurrence?.id!==${JSON.stringify(raced.id)}?row?.row.occurrence?.id:null})()`, 'concurrent settlement advances same keyed row');
  await wait(500);
  await check(`(async()=>{const {book}=(${store}).data;return book.transactions.some(t=>t.id===${JSON.stringify(raced.id)}&&t.amount===${raced.amount}&&t.status==='posted')&&!book.transactions.some(t=>t.id===${JSON.stringify(advanced)}&&t.status==='posted')})()`, 'delayed recurring tap cannot settle the advanced occurrence');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

  // The same browser profile retains the new chart order after an offline reload (no network bypass).
  await until("!!navigator.serviceWorker.controller", 'offline service worker controls page');
  await evaluate("location.hash='#charts'");
  await until("!!document.querySelector('.chart-order')", 'return to charts before offline');
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send('Page.reload');
  await until(`(async()=> JSON.stringify((${store}).data.book.charts.map(c=>c.id))===${JSON.stringify(JSON.stringify(reordered))})()`, 'chart order retained offline');
  await until("!!document.querySelector('.chart-order')", 'charts rendered offline');
  await check(`(async()=>JSON.stringify((${store}).data.book.charts.find(c=>c.id===${JSON.stringify(priorChart.id)}).tags)===${JSON.stringify(JSON.stringify(priorChart.tags))})()`,'chart tag order retained after offline reload');
  await tap("document.querySelector('.chart-order')");
  await check("!!document.querySelector('dialog[open] .chart-order-list')", 'new chart order modal works after offline reload');
  assert.deepEqual(errors, [], 'No uncaught browser errors');
  console.log('PASS offline reload; no uncaught browser errors');
} finally {
  socket?.close();
  chrome.kill();
  server.kill();
  await wait(300);
  await rm(profile, { recursive: true, force: true });
}
