import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
const root=process.cwd()
registerHooks({resolve(specifier, context, nextResolve){
  if (specifier.includes('.test-build/')) { const i=specifier.indexOf('.test-build/'); const p=specifier.slice(i+'.test-build/'.length).replace(/\.js$/,'.ts'); const f=path.join(root,p); if(fs.existsSync(f)) return nextResolve(f, context) }
  if (specifier.startsWith('@/')) specifier=pathToFileURL(path.join(root,specifier.slice(2))).href
  try { return nextResolve(specifier,context) } catch (err) {
    if ((specifier.startsWith('.') || specifier.startsWith('file:')) && !path.extname(specifier)) { try { return nextResolve(specifier+'.ts',context) } catch {} }
    throw err
  }
}})
globalThis.fetch = async () => { throw new Error('network disabled') }
