import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import '@xterm/xterm/css/xterm.css'

// Not: StrictMode bilinçli olarak kullanılmıyor — çift mount, pty'lerin
// iki kez oluşturulmasına yol açar.
createRoot(document.getElementById('root')!).render(<App />)
