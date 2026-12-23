const omega = require('@future-agi/omega-core')
const keys = Object.keys(omega)
const targets = ['defineWorkflow', 'TaggedSchema', 'Schema', 'WorkflowPersistence', 'createClient', 'createMemory']
targets.forEach((t) => {
  if (keys.includes(t)) console.log('YES', t)
  else console.log('NO', t)
})
console.log('total exports:', keys.length)
