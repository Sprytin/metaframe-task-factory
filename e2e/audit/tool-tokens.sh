#!/bin/bash
# Turn-1 context of `claude -p` with one built-in tool, minus the context with none = that tool's schema size.
work=$(mktemp -d); trap "rm -rf $work" EXIT; cd "$work" || exit 1
one() {
  env -i HOME="$HOME" PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin" LANG=C.UTF-8 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 \
    claude -p "Reply with the single word ok." --output-format stream-json --verbose --model claude-haiku-5-5 \
    --tools "$1" --disable-slash-commands --setting-sources project,local --strict-mcp-config --mcp-config '{"mcpServers":{}}' --max-turns 1 \
  | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let ctx=0,usd=0,tools="";
for(const l of s.split("\n")){if(!l)continue;let j;try{j=JSON.parse(l)}catch{continue}
if(j.type==="system"&&j.subtype==="init")tools=j.tools.join(",");
if(j.type==="assistant"&&!ctx){const u=j.message.usage;ctx=u.input_tokens+(u.cache_creation_input_tokens||0)+(u.cache_read_input_tokens||0)}
if(j.type==="result")usd=j.total_cost_usd}
console.log(process.argv[1]+"\t"+ctx+"\t"+usd+"\t"+tools)})' "${1:-none}"
}
for t in "" Read Edit Write Bash Grep Glob WebSearch WebFetch Task Agent NotebookEdit TodoWrite; do one "$t"; done
