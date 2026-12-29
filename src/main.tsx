import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { VisitCount } from './components/VisitCount'
import { seedIfEmpty } from './db'
import { initSync } from './sync/engine'
import './index.css'

// Ask the browser to keep this site's notes even when disk space runs low.
void navigator.storage?.persist?.()

seedIfEmpty().finally(() => {
  void initSync()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
      <VisitCount />
    </StrictMode>,
  )
})
