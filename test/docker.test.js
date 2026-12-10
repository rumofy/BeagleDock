const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  createDockerService,
  parseBytes,
  parsePorts,
  parsePsLines,
  parseMemAvailable,
  parseJsonLines,
  mergeContainers,
  classifyDockerError,
} = require("../electron/docker");
const { loadTs } = require("./load-ts.cjs");

const utils = loadTs(path.join(__dirname, "../src/features/docker/dockerUtils.ts"));

const ID_A = "a".repeat(12);
const ID_B = "b".repeat(12);
const ID_C = "c".repeat(12);

test("docker: sizes, ports and labels are parsed", () => {
  assert.equal(parseBytes("1.5GiB"), Math.round(1.5 * 1024 ** 3));
  assert.equal(parseBytes("512MB"), 512e6);
  assert.equal(parseBytes("0B"), 0);
  assert.equal(parseBytes("garbage"), 0);
  assert.deepEqual(parsePorts("0.0.0.0:8080->80/tcp, :::8080->80/tcp, 5432/tcp"), ["8080:80"]);
  assert.equal(parseMemAvailable("MemTotal: 16000000 kB\nMemAvailable:    4000000 kB\n"), 4000000 * 1024);
  assert.equal(parseMemAvailable("nothing"), null);
});

test("docker: json lines skip partial output", () => {
  assert.equal(parseJsonLines('{"ID":"1"}\n{"ID":"2"\nnot json\n{"ID":"3"}').length, 2);
});

const psLine = (row, project = "", workingDir = "", service = "") =>
  [JSON.stringify(row), JSON.stringify(project), JSON.stringify(workingDir), JSON.stringify(service)].join("\t");

test("docker: compose labels are read one by one, so paths with commas survive", () => {
  const [row] = parsePsLines(psLine({ ID: ID_A, Labels: "x=1,y=2" }, "shop", "/work/a,b/shop", "web") + "\r\n");
  assert.equal(row.project, "shop");
  assert.equal(row.workingDir, "/work/a,b/shop");
  assert.equal(row.service, "web");
  assert.equal(parsePsLines("garbage\n").length, 0);
});

test("docker: ps and stats are joined; stopped containers have no usage", () => {
  const ps = parsePsLines(
    [
      psLine({ ID: ID_A, Names: "shop-web-1", Image: "node", State: "running", Status: "Up 2h", Ports: "0.0.0.0:3000->3000/tcp" }, "shop", "/work/shop", "web"),
      psLine({ ID: ID_B, Names: "old", Image: "redis", State: "exited", Status: "Exited (0)", Ports: "" }),
    ].join("\n"),
  );
  const stats = [{ ID: ID_A, CPUPerc: "12.5%", MemUsage: "300MiB / 15GiB" }];
  const [web, old] = mergeContainers(ps, stats);
  assert.equal(web.project, "shop");
  assert.equal(web.service, "web");
  assert.equal(web.memoryBytes, 300 * 1024 ** 2);
  assert.equal(web.cpuPercent, 12.5);
  assert.equal(old.state, "exited");
  assert.equal(old.memoryBytes, 0);
});

test("docker: errors are told apart (Linux socket and Windows pipe)", () => {
  assert.equal(classifyDockerError({ code: "ENOENT" }), "not-installed");
  assert.equal(classifyDockerError({ message: "permission denied while trying to connect to the Docker daemon socket" }), "permission");
  assert.equal(classifyDockerError({ message: "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" }), "daemon-down");
  assert.equal(classifyDockerError({ message: "error during connect: open //./pipe/docker_engine: The system cannot find the file specified." }), "daemon-down");
  assert.equal(classifyDockerError({ message: "something else" }), "error");
});

test("docker: snapshot reports the failure as a status and shares the call in flight", async () => {
  let calls = 0;
  const service = createDockerService({
    hostMemory: () => ({ total: 8e9, available: 1e9 }),
    run: async () => {
      calls++;
      throw Object.assign(new Error("spawn docker ENOENT"), { code: "ENOENT" });
    },
  });
  const [first, second] = await Promise.all([service.snapshot(), service.snapshot()]);
  assert.equal(first, second);
  assert.equal(first.status, "not-installed");
  assert.equal(first.memoryTotalBytes, 8e9);
  assert.equal(calls, 1, "a failing ps ends the snapshot before the other calls");
});

test("docker: actions validate ids and stop with a short grace, in one call", async () => {
  const seen = [];
  const service = createDockerService({ run: async (args) => (seen.push(args), { stdout: "", stderr: "" }) });
  await service.act("stop", [ID_A, ID_B]);
  assert.deepEqual(seen[0], ["stop", "-t", "3", ID_A, ID_B]);
  await service.act("start", [ID_A]);
  assert.deepEqual(seen[1], ["start", ID_A]);
  await assert.rejects(service.act("stop", ["--all"]), /Invalid container id/);
  await assert.rejects(service.act("stop", ["abc; rm -rf /"]), /Invalid container id/);
  await assert.rejects(service.act("stop", []), /No containers/);
  await assert.rejects(service.act("prune", [ID_A]), /Unknown action/);
  await service.startProject("shop_api-2");
  assert.deepEqual(seen.at(-1), ["compose", "-p", "shop_api-2", "start"]);
  await assert.rejects(service.startProject("-p evil"), /Invalid project name/);
  await assert.rejects(service.startProject("../x"), /Invalid project name/);
});

const fakeDocker = ({ info, statsFails = false, calls = [] }) => async (args) => {
  calls.push(args[0]);
  if (args[0] === "info") return { stdout: info, stderr: "" };
  if (args[0] === "stats") {
    if (statsFails) throw new Error("timeout");
    return { stdout: JSON.stringify({ ID: ID_A, CPUPerc: "1%", MemUsage: "1GiB / 15GiB" }), stderr: "" };
  }
  return { stdout: psLine({ ID: ID_A, Names: "web", State: "running" }, "shop"), stderr: "" };
};

test("docker: on native Linux the pressure counts the whole machine, not only the containers", async () => {
  const service = createDockerService({
    platform: "linux",
    hostMemory: () => ({ total: 15e9, available: 2e9 }),
    run: fakeDocker({ info: '15000000000\t"Debian GNU/Linux 13"' }),
  });
  const snap = await service.snapshot();
  assert.equal(snap.memoryTotalBytes, 15e9);
  assert.equal(snap.systemUsedBytes, 13e9);
  assert.equal(snap.metrics, true);
});

test("docker: with Docker Desktop the VM's memory is the limit and info is read once", async () => {
  const calls = [];
  const service = createDockerService({
    platform: "win32",
    hostMemory: () => ({ total: 32e9, available: 1e9 }),
    run: fakeDocker({ info: '8000000000\t"Docker Desktop"', calls }),
  });
  const first = await service.snapshot();
  await service.snapshot();
  assert.equal(first.memoryTotalBytes, 8e9);
  assert.equal(first.systemUsedBytes, null);
  assert.equal(calls.filter((c) => c === "info").length, 1);
});

test("docker: a failing stats keeps the list so containers can still be stopped", async () => {
  const service = createDockerService({
    platform: "linux",
    hostMemory: () => ({ total: 15e9, available: 5e9 }),
    run: fakeDocker({ info: '15000000000\t"Ubuntu"', statsFails: true }),
  });
  const snap = await service.snapshot();
  assert.equal(snap.status, "ok");
  assert.equal(snap.metrics, false);
  assert.equal(snap.containers.length, 1);
  assert.equal(snap.containers[0].memoryBytes, 0);
});

const container = (id, project, state, memoryBytes, workingDir = "") => ({
  id, name: id, image: "img", state, status: "", ports: [], project, workingDir, service: "", memoryBytes, cpuPercent: 1,
});

test("docker ui: stacks group by project, heaviest running one first", () => {
  const groups = utils.groupContainers([
    container(ID_A, "small", "running", 100),
    container(ID_B, "big", "running", 900),
    container(ID_C, "idle", "exited", 0),
  ]);
  assert.deepEqual([...groups.map((g) => g.project)], ["big", "small", "idle"]);
  assert.deepEqual([...groups[2].stoppedIds], [ID_C]);
  assert.equal(utils.sumMemory([container(ID_A, "", "running", 5), container(ID_B, "", "exited", 7)]), 5);
  // Paused containers still hold their memory.
  assert.equal(utils.sumMemory([container(ID_A, "", "paused", 5)]), 5);
  const snap = { containers: [container(ID_A, "", "running", 5)], systemUsedBytes: null };
  assert.equal(utils.usedMemory(snap), 5);
  assert.equal(utils.usedMemory({ ...snap, systemUsedBytes: 900 }), 900);
});

test("docker ui: pressure levels and heaviest picks", () => {
  assert.equal(utils.pressureLevel(60, 100), "ok");
  assert.equal(utils.pressureLevel(70, 100), "warn");
  assert.equal(utils.pressureLevel(85, 100), "critical");
  assert.equal(utils.pressureLevel(5, 0), "ok");
  const list = [container(ID_A, "", "running", 1), container(ID_B, "", "running", 9), container(ID_C, "", "exited", 99)];
  assert.deepEqual([...utils.heaviest(list, 2).map((c) => c.id)], [ID_B, ID_A]);
});

test("docker ui: the current project matches on Linux and Windows paths", () => {
  assert.equal(utils.isCurrentProject("/home/me/shop", "/home/me/shop/api"), true);
  assert.equal(utils.isCurrentProject("C:\\work\\shop", "c:/work/shop"), true);
  assert.equal(utils.isCurrentProject("/home/me/shop", "/home/me/other"), false);
  // A conversation in a parent folder doesn't claim every stack under it.
  assert.equal(utils.isCurrentProject("/home/me/dev/shop", "/home/me/dev"), false);
  assert.equal(utils.isCurrentProject("", "/home/me"), false);
});
