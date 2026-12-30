'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createHarness() {
  const sourcePath = path.join(__dirname, '..', 'js', 'musicbookplayer.js');
  const source = fs.readFileSync(sourcePath, 'utf8');

  class MockClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    add(...names) {
      for (const n of names) this.set.add(n);
      this.el._className = Array.from(this.set).join(' ');
    }
    remove(...names) {
      for (const n of names) this.set.delete(n);
      this.el._className = Array.from(this.set).join(' ');
    }
    contains(name) {
      return this.set.has(name);
    }
  }

  class MockElement {
    constructor(tagName, id = '') {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.style = { visibility: '' };
      this.children = [];
      this.listeners = new Map();
      this.attributes = new Map();
      this.classList = new MockClassList(this);
      this._className = '';
      this.innerHTML = '';
      this.innerText = '';
      this.scrollLeft = 0;
      this.scrollWidth = 1000;
      this.scrollTop = 0;
      this.isContentEditable = false;
    }
    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val);
      this.classList.set = new Set(this._className.split(/\s+/).filter(Boolean));
    }
    appendChild(child) {
      this.children.push(child);
      return child;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === 'id') this.id = String(v);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      const list = this.listeners.get(event.type) || [];
      for (const fn of list) fn.call(this, event);
    }
  }

  const elementsById = new Map([
    ['content', new MockElement('div', 'content')],
    ['credits', new MockElement('div', 'credits')],
    ['track-number', new MockElement('div', 'track-number')],
    ['track-number-separator', new MockElement('div', 'track-number-separator')],
    ['track-title', new MockElement('h1', 'track-title')],
    ['part-title', new MockElement('h2', 'part-title')],
    ['album-title', new MockElement('h1', 'album-title')],
    ['album-artist', new MockElement('h2', 'album-artist')],
  ]);

  const audioPlayer = new MockElement('audio', 'audio-player');
  audioPlayer.src = '';
  audioPlayer.currentSrc = '';
  audioPlayer.currentTime = 0;
  audioPlayer.paused = true;
  audioPlayer.ended = false;
  audioPlayer.readyState = 4;
  audioPlayer.volume = 1;
  audioPlayer.playCalls = 0;
  audioPlayer.pauseCalls = 0;
  audioPlayer.setVolume = function (v) { this.volume = v; };
  audioPlayer.setSrc = function (s) {
    this.src = s;
    this.currentSrc = s;
  };
  audioPlayer.setCurrentTime = function (t) {
    this.currentTime = t;
  };
  audioPlayer.play = function () {
    this.playCalls += 1;
    this.paused = false;
    this.ended = false;
    this.dispatchEvent({ type: 'play' });
  };
  audioPlayer.pause = function () {
    this.pauseCalls += 1;
    this.paused = true;
    this.dispatchEvent({ type: 'pause' });
  };
  elementsById.set('audio-player', audioPlayer);

  const playPauseBtnDiv = new MockElement('div');
  playPauseBtnDiv.className = 'mejs-button mejs-playpause-button mejs-play';

  const selectors = new Map([
    ['head', new MockElement('head')],
    ['head title', null],
    ['body', new MockElement('body')],
    ['#audio-player', audioPlayer],
    ['.content', elementsById.get('content')],
    ['.mbp-cnts button', new MockElement('button')],
    ['.mbp-next button', new MockElement('button')],
    ['.mbp-prev button', new MockElement('button')],
    ['.mbp-loop button', new MockElement('button')],
    ['.mejs-controls .mejs-playpause-button', playPauseBtnDiv],
  ]);

  const tagMap = new Map([
    ['main', [new MockElement('main')]],
    ['html', [new MockElement('html')]],
  ]);

  const scriptEl = new MockElement('script');
  scriptEl.src = 'https://example.test/MusicBookPlayer/js/musicbookplayer.js';
  const linkEl = new MockElement('link');
  linkEl.href = 'https://example.test/MusicBookPlayer/css/styles.css';
  const cssPlayRule = { selectorText: '.mejs-controls .mejs-play button', style: { backgroundImage: '' } };
  linkEl.sheet = { cssRules: [cssPlayRule] };

  const docListeners = new Map();
  const document = {
    baseURI: 'https://example.test/book/index.html',
    createElement(tag) {
      return new MockElement(tag);
    },
    getElementById(id) {
      return elementsById.get(id) || null;
    },
    querySelector(sel) {
      if (selectors.has(sel)) return selectors.get(sel);
      if (sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
      return null;
    },
    getElementsByTagName(tag) {
      return tagMap.get(tag) || [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      const list = docListeners.get(event.type) || [];
      for (const fn of list) fn.call(document, event);
    },
  };

  const readyCallbacks = [];
  function $(arg) {
    if (typeof arg === 'function') {
      readyCallbacks.push(arg);
      return;
    }
    if (arg === 'script') return [scriptEl];
    if (arg === 'link') return [linkEl];
    if (typeof arg === 'string' && arg.startsWith('#')) {
      const el = elementsById.get(arg.slice(1));
      return el ? [el] : [];
    }
    return [];
  }

  let capturedMepOptions = null;
  class MediaElementPlayer {
    constructor(node, opts) {
      capturedMepOptions = opts;
      this.node = node;
      this.options = opts;
    }
  }

  const window = {
    location: { search: '' },
    scroll() {},
    open() {},
  };

  const context = vm.createContext({
    window,
    document,
    $,
    MediaElementPlayer,
    URL,
    console,
    setTimeout,
    clearTimeout,
  });

  vm.runInContext(source + '\nthis.MusicBookPlayer = MusicBookPlayer;', context);
  const MusicBookPlayer = context.MusicBookPlayer;

  MusicBookPlayer.create({
    title: 'Test Book',
    artist: 'Test Artist',
    image: 'cover.jpg',
  });
  MusicBookPlayer.addAudioPage({
    title: 'Track 1',
    audio: 'track1.mp3',
    image: 't1a.jpg',
    part: 'Part A',
    ptoffs: 0,
  });
  MusicBookPlayer.addAudioPage({
    image: 't1b.jpg',
    part: 'Part B',
    ptoffs: 120,
  });
  MusicBookPlayer.addAudioPage({
    title: 'Track 2',
    audio: 'track2.mp3',
    image: 't2.jpg',
  });
  MusicBookPlayer.addTocPage();

  for (const cb of readyCallbacks) cb();
  if (capturedMepOptions && typeof capturedMepOptions.success === 'function') {
    capturedMepOptions.success(audioPlayer, audioPlayer);
  }

  const mbp = MusicBookPlayer.getInstance();

  function dispatchKey(opts) {
    let defaultPrevented = false;
    const event = {
      type: 'keydown',
      key: '',
      code: '',
      keyCode: 0,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      target: selectors.get('body'),
      get defaultPrevented() {
        return defaultPrevented;
      },
      preventDefault() {
        defaultPrevented = true;
      },
      ...opts,
    };
    document.dispatchEvent(event);
    return event;
  }

  return {
    MusicBookPlayer,
    mbp,
    audioPlayer,
    elementsById,
    playPauseBtnDiv,
    getMepOptions: () => capturedMepOptions,
    dispatchKey,
  };
}

test('disables MediaElementPlayer built-in keyboard handler', () => {
  const { getMepOptions } = createHarness();
  assert.equal(getMepOptions().enableKeyboard, false);
});

test('play/pause via Space and MediaPlayPause keys', () => {
  const { mbp, audioPlayer, playPauseBtnDiv, dispatchKey } = createHarness();
  mbp.goto(1, false);
  assert.equal(audioPlayer.paused, true);

  const ev1 = dispatchKey({ key: ' ', code: 'Space', keyCode: 32 });
  assert.equal(ev1.defaultPrevented, true);
  assert.equal(audioPlayer.paused, false);
  assert.ok(playPauseBtnDiv.className.includes('mejs-pause'));

  const ev2 = dispatchKey({ key: ' ', code: 'Space', keyCode: 32 });
  assert.equal(ev2.defaultPrevented, true);
  assert.equal(audioPlayer.paused, true);
  assert.ok(playPauseBtnDiv.className.includes('mejs-play'));

  const ev3 = dispatchKey({ key: 'MediaPlayPause', keyCode: 179 });
  assert.equal(ev3.defaultPrevented, true);
  assert.equal(audioPlayer.paused, false);

  const ev4 = dispatchKey({ key: 'MediaPlayPause', keyCode: 179 });
  assert.equal(ev4.defaultPrevented, true);
  assert.equal(audioPlayer.paused, true);

  // Discrete MediaPlay / MediaPause keys
  const evPlay = dispatchKey({ key: 'MediaPlay' });
  assert.equal(evPlay.defaultPrevented, true);
  assert.equal(audioPlayer.paused, false);

  const evPlayAgain = dispatchKey({ key: 'MediaPlay' });
  assert.equal(evPlayAgain.defaultPrevented, true);
  assert.equal(audioPlayer.paused, false);

  const evPause = dispatchKey({ key: 'MediaPause' });
  assert.equal(evPause.defaultPrevented, true);
  assert.equal(audioPlayer.paused, true);
});

test('stop() method and MediaStop key pause playback and rewind to page ptoffs', () => {
  const { mbp, audioPlayer, playPauseBtnDiv, dispatchKey } = createHarness();
  assert.equal(typeof mbp.stop, 'function');

  // On a part page with ptoffs = 120
  mbp.goto(2, true);
  audioPlayer.setCurrentTime(145);
  assert.equal(audioPlayer.paused, false);

  mbp.stop();
  assert.equal(audioPlayer.paused, true);
  assert.equal(audioPlayer.currentTime, 120);
  assert.equal(mbp.currentPid, 2);
  assert.ok(playPauseBtnDiv.className.includes('mejs-play'));

  // Calling stop() when already paused still rewinds to ptoffs
  audioPlayer.setCurrentTime(135);
  mbp.stop();
  assert.equal(audioPlayer.paused, true);
  assert.equal(audioPlayer.currentTime, 120);

  // On a normal track page (ptoffs = 0) using MediaStop key
  mbp.goto(3, true);
  audioPlayer.setCurrentTime(42);
  const ev = dispatchKey({ key: 'MediaStop', keyCode: 178 });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(audioPlayer.paused, true);
  assert.equal(audioPlayer.currentTime, 0);
  assert.equal(mbp.currentPid, 3);

  // No-op when currentPid is out of range
  mbp.currentPid = -1;
  assert.doesNotThrow(() => mbp.stop());
});

test('next via ArrowRight and MediaTrackNext keys', () => {
  const { mbp, dispatchKey } = createHarness();
  mbp.goto(1, true);
  assert.equal(mbp.currentPid, 1);

  const ev1 = dispatchKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 });
  assert.equal(ev1.defaultPrevented, true);
  assert.equal(mbp.currentPid, 2);

  const ev2 = dispatchKey({ key: 'MediaTrackNext', keyCode: 176 });
  assert.equal(ev2.defaultPrevented, true);
  assert.equal(mbp.currentPid, 3);
});

test('prev via ArrowLeft and MediaTrackPrevious keys', () => {
  const { mbp, audioPlayer, dispatchKey } = createHarness();
  mbp.goto(3, true);
  assert.equal(mbp.currentPid, 3);

  const ev1 = dispatchKey({ key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 });
  assert.equal(ev1.defaultPrevented, true);
  assert.equal(mbp.currentPid, 2);

  // When currentTime > ptoffs + 2, prev rewinds to ptoffs instead of changing page
  audioPlayer.setCurrentTime(130);
  const ev2 = dispatchKey({ key: 'MediaTrackPrevious', keyCode: 177 });
  assert.equal(ev2.defaultPrevented, true);
  assert.equal(mbp.currentPid, 2);
  assert.equal(audioPlayer.currentTime, 120);

  // Pressing prev again moves to page 1
  const ev3 = dispatchKey({ key: 'MediaTrackPrevious', keyCode: 177 });
  assert.equal(ev3.defaultPrevented, true);
  assert.equal(mbp.currentPid, 1);
});

test('Escape closes credits if open, otherwise navigates to contents page', () => {
  const { mbp, elementsById, dispatchKey } = createHarness();
  const contentEl = elementsById.get('content');
  const creditsEl = elementsById.get('credits');

  mbp.goto(1, true);
  assert.equal(mbp.currentPid, 1);

  // If credits overlay is visible, Escape closes credits first
  mbp.showCredits(true);
  assert.equal(creditsEl.style.visibility, 'visible');
  const evClose = dispatchKey({ key: 'Escape', code: 'Escape', keyCode: 27 });
  assert.equal(evClose.defaultPrevented, true);
  assert.equal(creditsEl.style.visibility, 'hidden');
  assert.equal(mbp.currentPid, 1);

  // When playing, Escape scrolls to TOC without interrupting playback
  const evTocWhilePlaying = dispatchKey({ key: 'Escape', code: 'Escape', keyCode: 27 });
  assert.equal(evTocWhilePlaying.defaultPrevented, true);
  assert.equal(mbp.currentPid, 1);
  assert.equal(mbp.pageIdFromScrollPos(), mbp.tocPid);

  // When paused, Escape switches to TOC page
  mbp.goto(1, false);
  contentEl.scrollLeft = 200;
  const evTocWhilePaused = dispatchKey({ key: 'Escape', code: 'Escape', keyCode: 27 });
  assert.equal(evTocWhilePaused.defaultPrevented, true);
  assert.equal(mbp.currentPid, mbp.tocPid);
});

test('ignores modified keys, repeated keys, and editable targets', () => {
  const { mbp, audioPlayer, dispatchKey } = createHarness();
  mbp.goto(1, false);

  const evCtrl = dispatchKey({ key: ' ', code: 'Space', keyCode: 32, ctrlKey: true });
  assert.equal(evCtrl.defaultPrevented, false);
  assert.equal(audioPlayer.paused, true);

  const evMeta = dispatchKey({ key: 'ArrowRight', keyCode: 39, metaKey: true });
  assert.equal(evMeta.defaultPrevented, false);
  assert.equal(mbp.currentPid, 1);

  const evRepeat = dispatchKey({ key: ' ', code: 'Space', keyCode: 32, repeat: true });
  assert.equal(evRepeat.defaultPrevented, false);
  assert.equal(audioPlayer.paused, true);

  const evInput = dispatchKey({
    key: ' ',
    code: 'Space',
    keyCode: 32,
    target: { tagName: 'INPUT', isContentEditable: false },
  });
  assert.equal(evInput.defaultPrevented, false);
  assert.equal(audioPlayer.paused, true);

  const evEditable = dispatchKey({
    key: 'ArrowRight',
    keyCode: 39,
    target: { tagName: 'DIV', isContentEditable: true },
  });
  assert.equal(evEditable.defaultPrevented, false);
  assert.equal(mbp.currentPid, 1);
});
