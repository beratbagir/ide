// Dev modda dock'ta "Electron" yerine "Swarmist" görünsün diye node_modules
// içindeki Electron.app paketinin adını yamalar. npm install her seferinde
// paketi sıfırladığı için postinstall'da çalışır. Yalnızca macOS'ta gereklidir;
// paketlenmiş uygulamayı (npm run dist) etkilemez.
const { execFileSync } = require('child_process')
const { existsSync } = require('fs')
const { join } = require('path')

if (process.platform !== 'darwin') process.exit(0)

const plist = join(
  __dirname, '..', 'node_modules', 'electron', 'dist',
  'Electron.app', 'Contents', 'Info.plist'
)
if (!existsSync(plist)) process.exit(0)

const NAME = 'Swarmist'
try {
  for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${NAME}`, plist])
  }
  console.log(`Electron.app dev paketi "${NAME}" olarak yamalandı.`)
} catch (err) {
  // Yama başarısız olsa da kurulum sürsün — yalnızca kozmetik bir dokunuş.
  console.warn('Electron.app adı yamalanamadı:', err.message)
}
