import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

export async function buildWorker() {
  const bundle=async (name,define={})=>{
    const result=await build({entryPoints:[fileURLToPath(new URL(name,import.meta.url))],
      bundle:true,format:'esm',platform:'browser',target:'es2020',minify:true,write:false,define});
    return result.outputFiles[0].text;
  };
  const page=await readFile(new URL('index.html',import.meta.url),'utf8');
  const logo=await readFile(new URL('../../apps/site/public/brand/grantbase-wordmark-dark.svg',import.meta.url),'utf8');
  const script=await bundle('client.ts');
  return bundle('worker.ts',{PAGE:JSON.stringify(page.replace('<!-- grantbase-wordmark -->',logo)),SCRIPT:JSON.stringify(script)});
}
