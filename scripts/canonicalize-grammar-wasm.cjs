// Normalize instruction LEB encodings for older V8 without changing decoded WAT.
// WABT preserves custom sections but writes dylink.0 last; Emscripten requires it
// first. Moving that metadata section does not change code or index spaces.
function dylinkFirst(bytes) {
  let cursor=8;
  const sections=[];
  function u32(){let value=0,shift=0;for(let n=0;n<5;n++){
    if(cursor>=bytes.length)throw Error('Truncated WASM integer');
    const byte=bytes[cursor++];value+=(byte&127)*2**shift;
    if(!(byte&128))return value;shift+=7;
  }throw Error('Invalid WASM integer');}
  while(cursor<bytes.length){
    const start=cursor,id=bytes[cursor++],size=u32(),payload=cursor,end=payload+size;
    if(end>bytes.length)throw Error('Truncated WASM section');
    let name;if(id===0){const length=u32();if(cursor+length>end)throw Error('Invalid custom section');name=bytes.subarray(cursor,cursor+length).toString('utf8');}
    sections.push({name,bytes:bytes.subarray(start,end)});cursor=end;
  }
  const links=sections.filter(s=>s.name==='dylink.0');
  if(links.length!==1)throw Error('Expected one dylink.0 section');
  return Buffer.concat([bytes.subarray(0,8),links[0].bytes,...sections.filter(s=>s!==links[0]).map(s=>s.bytes)]);
}
let initialized;
module.exports=async function canonicalize(input){
  initialized??=require('wabt')();const wabt=await initialized;
  const options={readDebugNames:true,bulk_memory:true,reference_types:true,multi_value:true};
  const original=wabt.readWasm(input,options);let verified;
  try {
    original.validate();
    const expected=original.toText({foldExprs:false});
    const output=dylinkFirst(Buffer.from(original.toBinary({canonicalize_lebs:true,write_debug_names:true}).buffer));
    verified=wabt.readWasm(output,options);verified.validate();
    if(verified.toText({foldExprs:false})!==expected)throw Error('WASM decoded WAT changed');
    return output;
  } finally {original.destroy();verified?.destroy();}
};
