/*
 * openvibe-publishing/blocks-audio.js: the player of an audio block (lib/blocks.js, `:::audio`). A site serves this file
 * as it is and loads it with `defer` on a page that has `data-ov-audio`; without it the browser's own player shows.
 * One recording plays at a time. Pressing a line of the words plays from there, and the line being said is lit.
 * It listens on the document, so a page swapped in later works without starting it again.
 */
(function () {
    'use strict';
    if (window.__ovAudioBlocks) return;
    window.__ovAudioBlocks = true;
    document.documentElement.classList.add('ov-audio-on');
    const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const figureOf = (el) => (el && el.closest ? el.closest('[data-ov-audio]') : null);
    const soundOf = (fig) => fig.querySelector('audio');
    const lengthOf = (fig) => { const d = soundOf(fig).duration; return Number.isFinite(d) && d > 0 ? d : Number(fig.querySelector('.ov-audio-seek').max) || 0; };

    function draw(fig) {
        const sound = soundOf(fig), seek = fig.querySelector('.ov-audio-seek'), total = lengthOf(fig), now = sound.currentTime;
        if (total && Number(seek.max) !== total) seek.max = String(total);
        seek.value = String(now);
        seek.setAttribute('aria-valuetext', `${clock(now)} of ${clock(total)}`);
        fig.style.setProperty('--ov-audio-at', `${total ? Math.min(100, now / total * 100) : 0}%`);
        fig.querySelector('.ov-audio-time').textContent = clock(sound.paused && !now ? total : Math.max(0, total - now));
        let lit = null;
        const lines = fig.querySelectorAll('.ov-audio-line');
        if (!sound.paused || now) lines.forEach((l) => { if (Number(l.dataset.at) <= now + 0.15) lit = l; });
        lines.forEach((l) => l.toggleAttribute('data-now', l === lit));
    }
    function frame(fig) {
        if (!fig.isConnected) { soundOf(fig).pause(); return; }
        draw(fig);
        if (!soundOf(fig).paused) requestAnimationFrame(() => frame(fig));
    }
    function state(fig, playing) {
        const play = fig.querySelector('.ov-audio-play');
        fig.toggleAttribute('data-playing', playing);
        play.setAttribute('aria-label', play.getAttribute('aria-label').replace(/^(Play|Pause)/, playing ? 'Pause' : 'Play'));
    }
    function start(fig, at) {
        const sound = soundOf(fig);
        fig.removeAttribute('data-failed');
        if (sound.error) sound.load();
        if (at != null) sound.currentTime = at;
        const p = sound.play();
        if (p) p.catch((e) => { if (e.name !== 'AbortError') failed(fig); });
    }
    function failed(fig) {
        state(fig, false);
        fig.setAttribute('data-failed', '');
        fig.querySelector('.ov-audio-time').textContent = 'Try again';
    }

    document.addEventListener('click', (e) => {
        const fig = figureOf(e.target);
        if (!fig) return;
        if (e.target.closest('.ov-audio-play')) { if (soundOf(fig).paused) start(fig); else soundOf(fig).pause(); return; }
        const line = e.target.closest('.ov-audio-line');
        if (line && !e.target.closest('a') && (e.target.closest('.ov-audio-at') || !String(window.getSelection() || ''))) start(fig, Number(line.dataset.at));
    });
    document.addEventListener('input', (e) => {
        const fig = figureOf(e.target);
        if (fig && e.target.classList.contains('ov-audio-seek')) { soundOf(fig).currentTime = Number(e.target.value); draw(fig); }
    });
    // Sound events do not bubble, but the document still hears them on the way down.
    const on = (type, fn) => document.addEventListener(type, (e) => { const fig = e.target.tagName === 'AUDIO' && figureOf(e.target); if (fig) fn(fig); }, true);
    on('play', (fig) => {
        document.querySelectorAll('[data-ov-audio] audio').forEach((other) => { if (other !== soundOf(fig)) other.pause(); });
        state(fig, true);
        frame(fig);
    });
    on('pause', (fig) => { state(fig, false); draw(fig); });
    on('ended', (fig) => { soundOf(fig).currentTime = 0; draw(fig); });
    on('loadedmetadata', draw);
    on('error', failed);
})();
