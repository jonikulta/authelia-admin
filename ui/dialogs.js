import {
  Plus,
  Search,
  Pencil,
  Copy,
  GripVertical,
  ChevronUp,
  ChevronDown,
  FlaskConical,
  FileCode2,
  Trash2,
  ShieldCheck,
  KeyRound,
  ListFilter,
  TriangleAlert,
  Check,
  ChevronRight,
  LayoutDashboard,
  AppWindow,
  ListOrdered,
  Settings2,
  CodeXml,
  ScrollText,
  Archive,
  History,
  ChartNoAxesCombined,
  Menu,
  X,
  RefreshCw,
  RotateCw,
  CheckCircle2,
  Database,
  LogOut,
  Activity,
  Clock3,
  CircleCheck,
  CircleX,
  ArrowUpRight,
  Server,
  ArrowRight,
  Terminal,
  Save,
  Download,
  Pause,
  Play,
  FileText,
  Shield,
  HardDrive,
  LockKeyhole,
  Network,
  ChevronLeft,
  Users,
  KeySquare,
  ShieldEllipsis,
  CalendarDays,
  Timer,
  Radio,
  CircleDot,
} from 'lucide'
const icons = {
  Plus,
  Search,
  Pencil,
  Copy,
  GripVertical,
  ChevronUp,
  ChevronDown,
  FlaskConical,
  FileCode2,
  Trash2,
  ShieldCheck,
  KeyRound,
  ListFilter,
  TriangleAlert,
  Check,
  ChevronRight,
  LayoutDashboard,
  AppWindow,
  ListOrdered,
  Settings2,
  CodeXml,
  ScrollText,
  Archive,
  History,
  ChartNoAxesCombined,
  Menu,
  X,
  RefreshCw,
  RotateCw,
  CheckCircle2,
  Database,
  LogOut,
  Activity,
  Clock3,
  CircleCheck,
  CircleX,
  ArrowUpRight,
  Server,
  ArrowRight,
  Terminal,
  Save,
  Download,
  Pause,
  Play,
  FileText,
  Shield,
  HardDrive,
  LockKeyhole,
  Network,
  ChevronLeft,
  Users,
  KeySquare,
  ShieldEllipsis,
  CalendarDays,
  Timer,
  Radio,
  CircleDot,
}
const $ = (q) => document.querySelector(q)
const app = $('#app'),
  dialog = $('dialog')
const h = (value) =>
  String(value ?? '').replace(
    /[<>"'&]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '&': '&amp;' })[c],
  )
function icon(name, size = 17) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  for (const [key, value] of Object.entries({
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': true,
  }))
    svg.setAttribute(key, value)
  for (const [tag, attrs] of icons[name][2]) {
    const el = document.createElementNS(svg.namespaceURI, tag)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    svg.append(el)
  }
  return svg.outerHTML
}
const logo =
  '<svg width="35" height="38" viewBox="0 0 36 40" fill="none" aria-hidden="true"><path fill="#ad9aff" d="M18 1 34 7v12c0 9-7 16-16 20C9 35 2 28 2 19V7z"/><path fill="#7857e6" d="M18 1 34 7v12c0 9-7 16-16 20z"/><path fill="#171526" d="m18 7 11 22-5 3-6-13-6 13-5-3z"/><path fill="white" d="m18 20 4 9-4 3-4-3z"/></svg>'
const brand = '<div class="brand row">' + logo + '<div>Authelia<small>ADMIN PANEL</small></div></div>'
let toastId
const fmt = (t) =>
  t
    ? new Date(t).toLocaleString('en-GB', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—'
function age(t) {
  if (!t) return '—'
  const m = Math.max(0, Math.floor((Date.now() - new Date(t)) / 60000))
  return m >= 1440
    ? Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h'
    : m >= 60
      ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
      : m + 'm'
}
function toast(message) {
  const notice = dialog.open ? $('#dialog-notice') : $('#notice')
  notice.textContent = message
  clearTimeout(toastId)
  toastId = setTimeout(() => (notice.textContent = ''), 5000)
}
function modal(title, content) {
  $('#notice').textContent = ''
  dialog.setAttribute('aria-label', title)
  dialog.innerHTML =
    '<header class="between"><h2>' +
    h(title) +
    '</h2><button aria-label="Close" data-do="close">' +
    icon('X') +
    '</button></header><div class="dialog-body">' +
    content +
    '</div><div role="status" id="dialog-notice"></div>'
  if (!dialog.open) dialog.showModal()
  else dialog.querySelector('button').focus({ preventScroll: true })
  dialog.scrollTop = 0
  dialog.querySelector('.dialog-body').scrollTop = 0
}
function close() {
  dialog.close()
  dialog.replaceChildren()
}

export function dismiss() {
  if (!dialog.querySelector('[data-dirty]') || confirm('Discard unstaged edits?')) close()
}
dialog.oncancel = (e) => {
  e.preventDefault()
  dismiss()
}
dialog.onclick = (e) => {
  if (e.target === dialog && dialog.querySelector('nav')) dismiss()
}
function empty(text) {
  return '<div class="empty">' + icon('Terminal', 24) + h(text) + '</div>'
}
function download(file, data) {
  const el = document.createElement('a')
  el.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  el.download = file + '.json'
  el.click()
  setTimeout(() => URL.revokeObjectURL(el.href), 5000)
}

export { $, app, dialog, h, icon, brand, fmt, age, toast, modal, close, empty, download }
