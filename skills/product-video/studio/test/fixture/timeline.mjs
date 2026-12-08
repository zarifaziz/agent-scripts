// The fixture film: 24 beats (6 bars at 120 BPM, drop on bar 4) over the synthetic take
// that fixture.mjs draws. Every shot type, both formats.
const FULL = [0, 0, 1600, 1000];
const ANSWER = [1250, 270, 330, 260];

export default {
  takes: { app: 'rec/app' },
  formats: ['16:9', '1:1'],
  shots: [
    { type: 'hook', at: 0, lines: [
      { text: 'Your tools live *everywhere.*', beats: [0, 0.5, 1, 1.5], out: 2 },
      { text: 'Now they *meet.*', at: 2, step: 0.5 },
    ] },
    { type: 'footage', at: 4, take: 'app',
      line: { text: 'Turn tools *on* or off.', beats: [5, 5.25, 5.5, 5.75, 6] },
      play: [[4, 1.0], [6, 2.0]],                     // the Mail switch flips off at src 2.5 (beat 7)
      camera: [
        { at: 4, rect: FULL },
        { at: 4.5, dur: 1.5, on: 'tile-mail', max: 2.4 },
        { at: 6.5, dur: 1, on: 'mail-switch', max: 3 },
      ] },
    { type: 'chain', at: 8, take: 'app',
      line: { text: 'Pick the ones *you* use.', beats: [9, 9.25, 9.5, 9.75, 10] },
      play: [[8, 4.0]],                               // the Files switch flips off at src 5.0 (beat 10)
      path: [
        { at: 8, on: 'list' },
        { at: 8.5, on: 'tile-files', max: 2.4 },
        { at: 9.5, on: 'files-switch', max: 3 },
      ] },
    { type: 'chapter', at: 12, line: { text: 'Then you *ask.*', beats: [13, 13.5, 14] } },
    { type: 'footage', at: 16, take: 'app', payoff: true,
      line: { text: 'Straight into *the answer.*', beats: [17, 17.5, 18] },
      play: [[16, 5.5], [18.5, 7.0, 'hold']],         // the answer lands at src 6.0 (beat 17)
      camera: [
        { at: 16, rect: ANSWER },
        { at: 16, dur: 2, rect: [1255, 280, 320, 230], max: 2.85, ease: 'spring' },
      ] },
    { type: 'end', at: 20,
      logos: [
        { src: 'kit/logos/chat.svg', label: 'Chat', at: 20.25 },
        { src: 'kit/logos/files.svg', label: 'Files', at: 20.5 },
        { src: 'kit/logos/mail.svg', label: 'Mail', at: 20.75 },
      ],
      line: { text: 'Ready *now.*|For every team.', scale: 5 / 6, beats: [21, 21.25, 21.5, 21.75, 22] } },
  ],
};
