import { mountLandscape, editionDate, makePrint } from '../seasons/artwork.mjs'
import { frameAt } from '../seasons/scene.mjs'

function save(blob, name) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}

function filename(frame) {
  return (
    frame.place.name
      .split(',')[0]
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .toLowerCase() +
    '-' +
    frame.date
  )
}

export function saveScene(year, date) {
  const frame = frameAt(year, date)
  save(new Blob([JSON.stringify(year)], { type: 'application/json' }), filename(frame) + '-year.json')
}

// Freeze the selected reading while the host continues its normal refresh cycle.
export function openGallery(dialog, frame, style, reduced, metrics) {
  const find = (id) => dialog.querySelector('#' + id)
  const view = find('painting'),
    sheet = find('sheet'),
    action = find('artAction')
  const motion = find('motion'),
    back = find('artBack')
  const name = frame.place.name.split(',')[0]
  find('artInfo').classList.toggle('night', style.dark || frame.night)
  find('artTitle').textContent = name
  find('artDate').textContent = editionDate(frame)
  find('artStatus').textContent = ''
  dialog.querySelector('details').open = false
  find('artCredits').textContent = [frame.story?.source, ...frame.credits].filter(Boolean).join(' · ')
  view.setAttribute('role', frame.story ? 'group' : 'img')
  view.setAttribute('aria-label', frame.place.name + ', ' + editionDate(frame))
  dialog.showModal()
  const player = mountLandscape(view, frame, { ...style, paused: reduced.matches })
  let paused = reduced.matches,
    print = null
  function pause(value) {
    paused = value
    player.pause(paused || !!print)
    motion.textContent = paused ? 'Play' : 'Pause'
  }
  function preview(active) {
    sheet.hidden = !active
    view.hidden = active
    motion.hidden = active
    find('artInfo').hidden = active
    back.textContent = active ? '‹ Landscape' : '‹ Clock'
    action.textContent = active ? 'Save PNG' : 'Dated print'
    find('artStatus').textContent = ''
    if (active) {
      print = makePrint(frame, style)
      sheet.replaceChildren(print)
      metrics?.action('print_viewed')
    } else {
      if (print) print.width = 0
      print = null
      sheet.replaceChildren()
    }
    pause(paused)
  }
  preview(false)
  motion.onclick = () => pause(!paused)
  back.onclick = () => (print ? preview(false) : dialog.close())
  action.onclick = () => {
    if (!print) return preview(true)
    print.toBlob((blob) => {
      if (blob) {
        save(blob, filename(frame) + '.png')
        metrics?.action('export_requested', { format: 'png' })
      } else {
        metrics?.action('experience_error', { category: 'export' })
        find('artStatus').textContent = 'Image unavailable. Try again.'
      }
    })
  }
  dialog.oncancel = (e) => {
    if (print) {
      e.preventDefault()
      preview(false)
    }
  }
  function preference() {
    pause(reduced.matches)
  }
  reduced.addEventListener('change', preference)
  dialog.onclose = () => {
    reduced.removeEventListener('change', preference)
    player.destroy()
    if (print) print.width = 0
    sheet.replaceChildren()
    motion.onclick = back.onclick = action.onclick = dialog.oncancel = dialog.onclose = null
  }
}
