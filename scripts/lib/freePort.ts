import { createServer, type AddressInfo } from 'net';

/**
 * A port nothing is using, chosen by the operating system.
 *
 * Test scripts ask for one instead of naming a number, so they cannot
 * collide with each other, with a server left over from an earlier run, or
 * with whatever else the machine is running.
 *
 * It is free when returned, not reserved: something else could take it before
 * it is used. That is rare enough that only startDevServers, which every
 * browser suite goes through, tries again.
 */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}
