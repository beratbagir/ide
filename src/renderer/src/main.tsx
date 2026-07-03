import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import '@xterm/xterm/css/xterm.css'

// Pencere kontrol köşeleri (macOS solda, Windows sağda) React'ten ÖNCE
// boşaltılır — preload'a bağımlı değil, ilk boyamada uygulanır.
const ua = navigator.userAgent
document.documentElement.dataset.platform = ua.includes('Macintosh')
  ? 'darwin'
  : ua.includes('Windows')
    ? 'win32'
    : 'linux'

// Not: StrictMode bilinçli olarak kullanılmıyor — çift mount, pty'lerin
// iki kez oluşturulmasına yol açar.
createRoot(document.getElementById('root')!).render(<App />)
