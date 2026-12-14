// Entry point. The server is imported dynamically so that configuration errors
// are reported as a short message instead of a module-loading stack trace.
try {
    const { startServer } = await import("./server.js");
    await startServer();
} catch (error) {
    console.error(`Could not start the server: ${error.message || error.code}`);
    process.exit(1);
}
