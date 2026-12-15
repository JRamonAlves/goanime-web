#!/usr/bin/env node
// Bridge falso para testes e dev sem rede/Go. Cresce nos passos 5 e 8.
const [cmd] = process.argv.slice(2);
if (cmd === "--version") {
  console.log("goanime-bridge fake");
  process.exit(0);
}
console.error(`comando não suportado no fake: ${cmd}`);
process.exit(2);
