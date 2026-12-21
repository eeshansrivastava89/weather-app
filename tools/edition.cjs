// Build two local, self-contained hosts from a trusted scene download.
// Embed one date, its selected comparison (if present) and the shared geography.
const { buildSync } = require('esbuild')
const { readFileSync, mkdirSync, writeFileSync } = require('node:fs')
const { resolve } = require('node:path')

async function build(input, date, directory) {
  if (!directory) throw Error('Expected scene.json YYYY-MM-DD output-directory')
  const { frameAt } = await import('../seasons/scene.mjs')
  const scene = JSON.parse(readFileSync(input, 'utf8'))
  const frame = frameAt(scene, date, { story: true })
  const data = JSON.stringify(frame).replaceAll('<', '\\u003c')
  const root = resolve(__dirname, '..')
  mkdirSync(directory, { recursive: true })
  for (const name of ['landscape', 'print']) {
    const code = buildSync({
      stdin: {
        contents: `
        import {mountLandscape,makePrint,editionDate} from './seasons/artwork.mjs'
        const frame=JSON.parse(document.querySelector('#data').textContent)
        document.title=frame.place.name+' · '+editionDate(frame)
        const host=document.querySelector('main')
        ${
          name === 'print'
            ? `
          const sheet=makePrint(frame)
          host.style.bottom='72px'
          host.removeAttribute('role')
          host.append(sheet)
          document.querySelector('a').href=sheet.toDataURL()
        `
            : `
          if(frame.story)host.setAttribute('role','group')
          host.setAttribute('aria-label',document.title)
          document.querySelector('p').textContent=document.title+' · Illustration · '+(frame.story?frame.story.source+' · ':'')+frame.credits.join(' · ')+
            (frame.gaps.length?' · Missing '+frame.gaps.join(', '):'')
          const play=document.querySelector('button')
          const preference=matchMedia('(prefers-reduced-motion: reduce)')
          let paused=preference.matches
          const player=mountLandscape(host,frame,{paused})
          function update(value) {
            paused=value
            player.pause(value)
            play.textContent=value?'Play':'Pause'
          }
          update(paused)
          play.onclick=()=>update(!paused)
          preference.onchange=()=>update(preference.matches)
          addEventListener('pagehide',e=>{if(!e.persisted)player.destroy()})
        `
        }
      `,
        resolveDir: root,
      },
      write: false,
      bundle: true,
      minify: true,
      platform: 'browser',
    }).outputFiles[0].text
    const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>Landscape</title>
<style>
body{margin:0;background:#211d19;color:#fff6e6;font:15px/1.45 system-ui}
main{position:fixed;inset:0;display:grid;place-items:center}
@media (orientation:portrait){main[role]{bottom:50px;mask-image:linear-gradient(#000 calc(100% - 32px),transparent)}}
main>canvas:only-child{max-width:96vw;max-height:calc(100dvh - 82px)}
footer{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);display:flex;background:#201d19e6;border-radius:40px}
button,summary,a{cursor:pointer;font:inherit;background:none;border:0;padding:12px 21px;color:inherit;list-style:none;white-space:nowrap;text-decoration:none}
a{background:#f7f0e2;color:#241e19;border-radius:30px}
p{position:absolute;width:min(380px,77vw);left:50%;transform:translateX(-50%);bottom:100%;padding:18px;background:#211d19;border-radius:6px}
</style>
<main role="img"></main>
<footer>${name === 'print' ? '<a download="' + date + '.png">Save PNG</a>' : '<button>Pause</button><details><summary>Credits</summary><p></p></details>'}</footer>
<script type="application/json" id="data">${data}</script>
<script>${code}</script></html>`
    writeFileSync(resolve(directory, name + '.html'), html, { flag: 'wx' })
  }
}
build(...process.argv.slice(2)).catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
