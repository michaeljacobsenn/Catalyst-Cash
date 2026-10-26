/* global ObjC, $, Ref -- macOS osascript supplies the Objective-C bridge. */
// Fixed prospective source-adopted approval profile transport. Profile bytes are data on FD4, never script text.
ObjC.import("Foundation");
ObjC.bindFunction("recv", ["long", ["int", "void *", "unsigned long", "int"]]);
ObjC.bindFunction("send", ["long", ["int", "void *", "unsigned long", "int"]]);
ObjC.bindFunction("__error", ["int *", []]);
function run(argv) {
  if (argv.length !== 1 || !/^\//.test(argv[0]) || argv[0].length > 1024) throw Error("FIXED_PATH_REQUIRED");
  var task = $.NSTask.alloc.init, launched = false, reaped = false;
  var buffer = $.NSMutableData.dataWithLength(1), stop = null, stoppingAt = null;
  var start = Number($.NSProcessInfo.processInfo.systemUptime), wall = Date.now();
  function frame(value) {
    var data = $.NSString.alloc.initWithUTF8String(JSON.stringify(value) + "\n").dataUsingEncoding($.NSUTF8StringEncoding);
    if (Number(data.length) > 256 || Number($.send(3, data.bytes, Number(data.length), 0x80080)) !== Number(data.length))
      throw Error("CONTROL_WRITE_REFUSED"); // DONTWAIT | NOSIGNAL: control delivery must never block cleanup.
  }
  function elapsed() { return Number($.NSProcessInfo.processInfo.systemUptime) - start; }
  function cancel(reason) { if (stop === null) { stop = reason; stoppingAt = elapsed(); task.terminate; } }
  try {
    if (!task.respondsToSelector("setLaunchRequirementData:")) throw Error("LAUNCH_REQUIREMENT_UNAVAILABLE");
    var profileHandle = $.NSFileHandle.alloc.initWithFileDescriptor(4), profileBytes = $.NSMutableData.data;
    while (true) {
      var part = profileHandle.readDataOfLength(1024);
      if (Number(part.length) === 0) break;
      if (Number(profileBytes.length) + Number(part.length) > 8192) throw Error("PROFILE_DATA_OVERFLOW");
      profileBytes.appendData(part);
    }
    profileHandle.closeFile;
    var profileText = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(profileBytes, $.NSUTF8StringEncoding));
    var profile = JSON.parse(profileText);
    if (!profile || Object.keys(profile).sort().join() !== "launchRequirementBase64,profile,schemaVersion"
      || profile.schemaVersion !== 1 || profile.profile !== "K1_SOURCE_ADOPTED_APPROVAL_V1"
      || typeof profile.launchRequirementBase64 !== "string" || profile.launchRequirementBase64.length > 5464
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(profile.launchRequirementBase64))
      throw Error("PROFILE_DATA_REQUIRED");
    var requirement = $.NSData.alloc.initWithBase64EncodedStringOptions(profile.launchRequirementBase64, 0);
    if (!requirement || Number(requirement.length) < 1 || Number(requirement.length) > 4096
      || ObjC.unwrap(requirement.base64EncodedStringWithOptions(0)) !== profile.launchRequirementBase64)
      throw Error("REQUIREMENT_DATA_REQUIRED");
    task.launchRequirementData = requirement;
    task.executableURL = $.NSURL.fileURLWithPath(argv[0]);
    task.arguments = ["--approve"];
    task.environment = { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" };
    task.currentDirectoryURL = $.NSURL.fileURLWithPath("/");
    task.standardInput = $.NSFileHandle.fileHandleWithStandardInput;
    // Inherited handles: Node drains both streams while this thread owns cancellation and reaping.
    task.standardOutput = $.NSFileHandle.fileHandleWithStandardOutput;
    task.standardError = $.NSFileHandle.fileHandleWithStandardError;
    frame({ event: "ready" });
    var error = Ref();
    if (!task.launchAndReturnError(error)) throw Error("CONSTRAINED_LAUNCH_REFUSED");
    launched = true;
    frame({ event: "launched", pid: Number(task.processIdentifier) });
    while (task.isRunning) {
      var count = Number($.recv(3, buffer.mutableBytes, 1, 0x80));
      if (count >= 0) cancel(count === 0 ? "SUPERVISOR_LOST" : "CANCELLED");
      else if (![4, 35].includes(Number($.__error()[0]))) cancel("CONTROL_READ_REFUSED");
      var age = elapsed();
      if (age < 0 || Date.now() < wall || Math.abs(Date.now() - wall - age * 1000) > 1000) cancel("CLOCK_INTERRUPTED");
      if (age >= 55) cancel("DEADLINE");
      if (stop !== null && age - stoppingAt >= 0.25) throw Error("OWNED_TERMINATION_UNCONFIRMED");
      $.NSThread.sleepForTimeInterval(0.02);
    }
    task.waitUntilExit;
    reaped = true;
    frame({ event: "reaped", status: Number(task.terminationStatus), reason: Number(task.terminationReason), stop: stop });
  } finally {
    if (launched && !reaped) {
      if (task.isRunning) task.terminate;
      var cleanupStart = elapsed();
      while (task.isRunning && elapsed() - cleanupStart < 0.25) $.NSThread.sleepForTimeInterval(0.01);
      cleanupStart = elapsed();
      while (task.isRunning && elapsed() - cleanupStart < 0.5) $.NSThread.sleepForTimeInterval(0.01);
      if (!task.isRunning) { task.waitUntilExit; reaped = true; }
      // If the OS has not terminated it, exit this interpreter; the pinned native ancestor guardian refuses.
      // This exceptional path never emits a successful completion or claims interpreter reaping.
    }
  }
  return undefined;
}

void run; // osascript invokes this named entry; this reference performs no launch.
