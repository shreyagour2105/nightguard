import("@future-agi/omega-sdk")
  .then(({ runAgent }) => {
    if (typeof runAgent !== "function") throw Error("Missing Omega runAgent")
    console.log("Omega SDK exports runAgent")
  })
  .catch(() => {
    console.error("Omega SDK check failed")
    process.exitCode = 1
  })
