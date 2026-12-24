// Tools that read real model weights run on GitHub's machines, never on the company Mac. Import this first: anywhere else the
// tool stops before it opens a connection. A rented server says so itself with REAL_WEIGHTS_HERE=yes.
if (process.env.GITHUB_ACTIONS !== 'true' && process.env.REAL_WEIGHTS_HERE !== 'yes') {
  console.error('This tool reads real model weights, so it only runs on GitHub (gh workflow run …) or on a rented machine.');
  process.exit(1);
}
