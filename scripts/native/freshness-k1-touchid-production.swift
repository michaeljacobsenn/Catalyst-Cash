// Inactive K1 helper. No enrollment, import, key generation, network or private-key export.
// Public pins stay empty until a separately approved, independently reviewed enrollment ceremony.
// The ceremony must establish biometryCurrentSet + privateKeyUsage, WhenUnlockedThisDeviceOnly.
// A software key or ordinary P-256 signature is never proof of that custody.
import Foundation
import Security
import LocalAuthentication
import CryptoKit
import Darwin

private let keyId = "catalystcash-k1-touchid-v1"
private let keyTag = Data("com.catalystcash.freshness.k1.touchid.v1".utf8)
private let keychainAccessGroup = "4ETPMUFF46.com.catalystcash.freshness.k1.helper"
private let pinnedSPKIs: [String: Data] = [keyId: Data(base64Encoded: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEbRsHPlGNCR/C+Tzbpcom8liP/C1aJiW8LtO8zeG/XvFCt1K/W1NRkiwLkqy1MXh3SWbqMIsnxbg6f8DVEmvr2Q==")!]
private let hashFields = ["configSha256", "stageDigest", "manifestDigest", "tupleDigest",
                          "authorityDigest", "floorDigest", "sourceWindowDigest", "nonce"]
private let commitFields = ["appSnapshotCommit", "implementationCommit"]
private let baseFields = ["schemaVersion", "type", "purpose", "signingPath", "scope", "civilDate",
                      "ownerPrincipalId", "ownerEpoch", "issuedAt", "expiresAt"] + hashFields + commitFields
private struct Refusal: Error { let code: String }
private func require(_ condition: Bool, _ code: String) throws {
    if !condition { throw Refusal(code: code) }
}
private func matches(_ value: String, _ pattern: String) -> Bool {
    value.range(of: pattern, options: .regularExpression) != nil
}
private func instant(_ value: String) throws -> Date {
    try require(matches(value, "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$"), "TIME_INVALID")
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
    formatter.isLenient = false
    guard let date = formatter.date(from: value), formatter.string(from: date) == value else {
        throw Refusal(code: "TIME_INVALID")
    }
    return date
}
private func civil(_ date: Date) -> (String, Int) {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(identifier: "America/New_York")
    formatter.dateFormat = "yyyy-MM-dd HH"
    let parts = formatter.string(from: date).split(separator: " ")
    return (String(parts[0]), Int(parts[1]) ?? -1)
}
private func integer(_ value: Any?, _ maximum: Int) -> Int? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
          number.doubleValue >= 1, number.doubleValue <= Double(maximum),
          number.doubleValue.rounded() == number.doubleValue else { return nil }
    return number.intValue
}
private struct Challenge {
    let object: [String: Any]
    let canonical: String
    let payload: Data
    let issued: Date
    let expires: Date
    let civilDate: String
    init(_ data: Data) throws {
        try require(data.count > 0 && data.count <= 16384, "INPUT_SIZE")
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw Refusal(code: "CHALLENGE_SHAPE")
        }
        guard let version = integer(object["schemaVersion"], 2) else { throw Refusal(code: "DOMAIN") }
        let fields = baseFields + (version == 2 ? ["contextDigest"] : [])
        try require(Set(object.keys) == Set(fields), "CHALLENGE_SHAPE")
        func string(_ key: String) throws -> String {
            guard let text = object[key] as? String else { throw Refusal(code: "STRING_REQUIRED") }
            return text
        }
        try require(try string("type") == "pilot-k1-presence-challenge", "DOMAIN")
        try require(try string("purpose") == "APPROVE_ONE_TODAY_CYCLE_AND_TWO_ANCHOR_RECORDS", "DOMAIN")
        try require(try string("signingPath") == "K1_SUPERVISED", "DOMAIN")
        try require(try string("scope") == "EXACT_TWO_RECORD_CAPTURE_PAYPAL_ONEPAY", "DOMAIN")
        let day = try string("civilDate")
        try require(matches(day, "^\\d{4}-\\d{2}-\\d{2}$"), "OWNER_OR_DAY")
        try require(matches(try string("ownerPrincipalId"), "^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$"), "OWNER_OR_DAY")
        guard let epoch = integer(object["ownerEpoch"], 2147483647) else { throw Refusal(code: "OWNER_OR_DAY") }
        for field in hashFields + (version == 2 ? ["contextDigest"] : []) { try require(matches(try string(field), "^[a-f0-9]{64}$"), "DIGEST") }
        for field in commitFields { try require(matches(try string(field), "^[a-f0-9]{40}$"), "COMMIT") }
        let issued = try instant(string("issuedAt")), expires = try instant(string("expiresAt"))
        let duration = expires.timeIntervalSince(issued), issuedCivil = civil(issued)
        try require(duration > 0 && duration <= 1800 && issuedCivil.0 == day && issuedCivil.1 >= 9
                    && civil(expires).0 == day, "WINDOW")
        // All strings are restricted ASCII with no quote/backslash/control characters.
        // Manual encoding avoids Foundation slash escaping and numeric/Unicode drift.
        let canonical = fields.sorted().map { field -> String in
            if field == "schemaVersion" { return "\"" + field + "\":" + String(version) }
            if field == "ownerEpoch" { return "\"" + field + "\":" + String(epoch) }
            return "\"" + field + "\":\"" + (object[field] as? String ?? "") + "\""
        }.joined(separator: ",")
        let json = "{" + canonical + "}"
        try require(Data(json.utf8) == data, "CANONICAL_INPUT_REQUIRED")
        self.object = object; self.canonical = json; self.issued = issued; self.expires = expires; self.civilDate = day
        self.payload = Data(("CatalystCash/catalog-envelope/v1\nECDSA-P256-SHA256\n" + keyId + "\n" + json).utf8)
    }
    func requireCurrent(_ now: Date) throws {
        let today = civil(now)
        try require(now >= issued && now < expires && today.0 == civilDate && today.1 >= 9, "NOT_CURRENT_TODAY")
    }
}
private func base64url(_ data: Data) -> String {
    data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}

// Self-termination only: native work never survives loss of its original parent/supervisor lineage.
// Kernel birth identities prevent PID reuse from reviving an ancestor; no external PID is signaled.
private struct AncestorIdentity: Equatable {
    let pid: Int32
    let parent: UInt32
    let uid: uid_t
    let seconds: UInt64
    let microseconds: UInt64
}
private func ancestor(_ pid: Int32) throws -> AncestorIdentity {
    try require(pid > 1, "LIFECYCLE_ANCESTOR_UNAVAILABLE")
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    try require(proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size
                && info.pbi_pid == UInt32(pid) && info.pbi_status != UInt32(SZOMB)
                && info.pbi_uid == getuid(), "LIFECYCLE_ANCESTOR_UNAVAILABLE")
    return AncestorIdentity(pid: pid, parent: info.pbi_ppid, uid: info.pbi_uid,
                            seconds: info.pbi_start_tvsec, microseconds: info.pbi_start_tvusec)
}
private struct NativeLifetime {
    let parent: AncestorIdentity
    let supervisor: AncestorIdentity
    let startedMonotonic: TimeInterval
    let startedWall: TimeInterval
    let maximumSeconds: TimeInterval
    init(mode: String) throws {
        parent = try ancestor(getppid())
        try require(parent.parent <= UInt32(Int32.max), "LIFECYCLE_ANCESTOR_UNAVAILABLE")
        supervisor = try ancestor(Int32(parent.parent))
        startedMonotonic = ProcessInfo.processInfo.systemUptime
        startedWall = Date().timeIntervalSinceReferenceDate
        maximumSeconds = mode == "--approve" ? 60 : 5
    }
    func requireCurrent() throws {
        let elapsed = ProcessInfo.processInfo.systemUptime - startedMonotonic
        let wallElapsed = Date().timeIntervalSinceReferenceDate - startedWall
        try require(elapsed >= 0 && wallElapsed >= 0 && elapsed < maximumSeconds && wallElapsed < maximumSeconds, "LIFECYCLE_DEADLINE")
        try require(abs(elapsed - wallElapsed) <= 1, "LIFECYCLE_CLOCK_CHANGED")
        try require(getppid() == parent.pid && (try ancestor(parent.pid)) == parent
                    && (try ancestor(supervisor.pid)) == supervisor, "LIFECYCLE_ANCESTOR_CHANGED")
    }
}
private var nativeLifetime: NativeLifetime?
private var lifetimeTimer: DispatchSourceTimer?
private func startNativeLifetime(mode: String) throws {
    let lifetime = try NativeLifetime(mode: mode)
    try lifetime.requireCurrent()
    nativeLifetime = lifetime
    let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "com.catalystcash.k1.lifetime"))
    timer.schedule(deadline: .now() + .milliseconds(25), repeating: .milliseconds(50))
    timer.setEventHandler {
        do { try lifetime.requireCurrent() }
        catch {
            _exit(78) // Diagnostic delivery must never delay self-termination.
        }
    }
    lifetimeTimer = timer
    timer.resume()
}

private func terminateRefused(_ code: String) -> Never {
    // Best effort only on nonblocking pipes/sockets. A regular file/terminal may block despite O_NONBLOCK.
    var info = stat()
    if fstat(STDERR_FILENO, &info) == 0 {
        let kind = info.st_mode & S_IFMT
        let flags = fcntl(STDERR_FILENO, F_GETFL)
        if (kind == S_IFIFO || kind == S_IFSOCK), flags >= 0,
           fcntl(STDERR_FILENO, F_SETFL, flags | O_NONBLOCK) == 0 {
            let bytes = Data(("K1_" + code + "\n").utf8)
            _ = bytes.withUnsafeBytes { buffer in
                Darwin.write(STDERR_FILENO, buffer.baseAddress, buffer.count)
            }
        }
    }
    _exit(78)
}

private func requireNativeLifetime() throws {
    guard let lifetime = nativeLifetime else { throw Refusal(code: "LIFECYCLE_UNAVAILABLE") }
    try lifetime.requireCurrent()
}

private func approve(_ challenge: Challenge) throws -> [String: Any] {
    // This refusal precedes LAContext, keychain lookup, authentication and signing.
    guard let pinned = pinnedSPKIs[keyId] else { throw Refusal(code: "HUMAN_KEY_NOT_ENROLLED") }
    try challenge.requireCurrent(Date())
    let context = LAContext()
    defer { context.invalidate() }
    context.touchIDAuthenticationAllowableReuseDuration = 0
    context.localizedFallbackTitle = ""
    context.localizedReason = "Approve CatalystCash OnePay/PayPal, one cycle and two anchor records for "
        + challenge.civilDate + ", tuple " + String((challenge.object["tupleDigest"] as? String ?? "").prefix(12))
    var availabilityError: NSError?
    try require(context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &availabilityError)
                && context.biometryType == .touchID, "TOUCH_ID_UNAVAILABLE")
    let semaphore = DispatchSemaphore(value: 0)
    var authenticated = false
    context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: context.localizedReason) { success, _ in
        authenticated = success
        semaphore.signal()
    }
    try require(semaphore.wait(timeout: .now() + 45) == .success && authenticated, "BIOMETRIC_REFUSED")
    // Exact independently enrolled key only. Missing/ambiguous keys never cause enrollment.
    let query: [String: Any] = [kSecClass as String: kSecClassKey, kSecAttrApplicationTag as String: keyTag,
        kSecAttrKeyClass as String: kSecAttrKeyClassPrivate, kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecUseDataProtectionKeychain as String: true, kSecAttrAccessGroup as String: keychainAccessGroup,
        kSecReturnRef as String: true, kSecMatchLimit as String: kSecMatchLimitAll,
        kSecUseAuthenticationContext as String: context]
    var result: CFTypeRef?
    try require(SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, "KEY_UNAVAILABLE")
    guard let refs = result as? [SecKey], refs.count == 1 else { throw Refusal(code: "KEY_AMBIGUOUS") }
    let key = refs[0]
    guard let attributes = SecKeyCopyAttributes(key) as? [String: Any] else { throw Refusal(code: "KEY_ATTRIBUTES") }
    try require(attributes[kSecAttrTokenID as String] as? String == kSecAttrTokenIDSecureEnclave as String
                && attributes[kSecAttrKeyType as String] as? String == kSecAttrKeyTypeECSECPrimeRandom as String
                && integer(attributes[kSecAttrKeySizeInBits as String], 256) == 256, "ENCLAVE_KEY_REQUIRED")
    guard let publicKey = SecKeyCopyPublicKey(key),
          let publicBytes = SecKeyCopyExternalRepresentation(publicKey, nil) as Data? else {
        throw Refusal(code: "PUBLIC_KEY_UNAVAILABLE")
    }
    let publicP256 = try P256.Signing.PublicKey(x963Representation: publicBytes)
    try require(publicP256.derRepresentation == pinned, "ENROLLED_KEY_CHANGED")
    try challenge.requireCurrent(Date())
    try require(SecKeyIsAlgorithmSupported(key, .sign, .ecdsaSignatureMessageX962SHA256), "SIGNATURE_ALGORITHM")
    try requireNativeLifetime()
    guard let der = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, challenge.payload as CFData, nil) as Data? else {
        throw Refusal(code: "SIGNATURE_REFUSED")
    }
    let raw = try P256.Signing.ECDSASignature(derRepresentation: der).rawRepresentation
    try require(raw.count == 64, "SIGNATURE_ENCODING")
    var receipt = challenge.object
    receipt["signature"] = ["algorithm": "ECDSA-P256-SHA256", "keyId": keyId, "value": base64url(raw)]
    return receipt
}

private func readonlyDeviceAccountBindings() -> [String: Any] {
    func unavailable(_ code: String) -> [String: Any] {
        ["deviceBindingSha256": NSNull(), "accountBindingSha256": NSNull(), "identityError": code]
    }
    var identifier: uuid_t = (0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
    var timeout = timespec(tv_sec: 2, tv_nsec: 0)
    let status = withUnsafeMutableBytes(of: &identifier) { bytes -> Int32 in
        guard let pointer = bytes.baseAddress else { return -1 }
        return gethostuuid(pointer.assumingMemoryBound(to: UInt8.self), &timeout)
    }
    let hardware = withUnsafeBytes(of: &identifier) { Data($0) }
    guard status == 0, hardware.contains(where: { $0 != 0 }) else { return unavailable("DEVICE_BINDING_UNAVAILABLE") }
    guard let account = getpwuid(getuid()), account.pointee.pw_uid == getuid(),
          let name = account.pointee.pw_name, let home = account.pointee.pw_dir else {
        return unavailable("ACCOUNT_BINDING_UNAVAILABLE")
    }
    func hash(_ bytes: Data) -> String { SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined() }
    let device = hash(Data("CatalystCash.K1.DeviceBinding.v1".utf8) + hardware)
    let publicAccount: [String: Any] = ["deviceBindingSha256": device, "uid": Int(getuid()),
                                      "name": String(cString: name), "home": String(cString: home)]
    guard let accountBytes = try? JSONSerialization.data(withJSONObject: publicAccount, options: [.sortedKeys]) else {
        return unavailable("ACCOUNT_BINDING_UNAVAILABLE")
    }
    // Only domain-separated hashes escape: no raw host UUID, username, UID or home path is returned.
    return ["deviceBindingSha256": device,
            "accountBindingSha256": hash(Data("CatalystCash.K1.AccountBinding.v1".utf8) + accountBytes),
            "identityError": NSNull()]
}
private func capabilities() -> [String: Any] {
    // Availability only: this policy is never evaluated and no key is queried or created.
    let context = LAContext()
    defer { context.invalidate() }
    var error: NSError?
    let available = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
    var output: [String: Any] = ["schemaVersion": 2, "type": "k1-readonly-device-capability",
            "observedAt": ISO8601DateFormatter().string(from: Date()),
            "biometricPolicyAvailable": available, "touchID": context.biometryType == .touchID,
            "secureEnclaveAvailable": SecureEnclave.isAvailable, "errorCode": error?.code as Any? ?? NSNull(),
            "pinnedHumanKeys": pinnedSPKIs.count, "providerAdopted": false,
            "authenticationRequested": false, "keychainAccessed": false, "keyCreated": false, "signed": false,
            "humanPresenceQualified": false, "executionAuthority": false, "claimAllowed": false]
    output.merge(readonlyDeviceAccountBindings()) { _, new in new }
    return output
}
do {
    guard CommandLine.arguments.count == 2, ["--validate", "--approve", "--capabilities"].contains(CommandLine.arguments[1]) else {
        throw Refusal(code: "USAGE")
    }
    try startNativeLifetime(mode: CommandLine.arguments[1])
    defer { lifetimeTimer?.cancel() }
    let output: [String: Any]
    if CommandLine.arguments[1] == "--capabilities" {
        output = capabilities() // Fixed read-only command exits without waiting for stdin.
    } else {
        var data = Data()
        while let chunk = try FileHandle.standardInput.read(upToCount: 16385 - data.count), !chunk.isEmpty {
            data.append(chunk)
            try require(data.count <= 16384, "INPUT_SIZE")
        }
        let challenge = try Challenge(data)
        if CommandLine.arguments[1] == "--validate" {
            output = ["type": "k1-challenge-bytes-only", "executionAuthority": false,
                      "payloadSha256": SHA256.hash(data: challenge.payload).map { String(format: "%02x", $0) }.joined(),
                      "payload": String(decoding: challenge.payload, as: UTF8.self)]
        } else { output = try approve(challenge) }
    }
    try requireNativeLifetime()
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: output, options: [.sortedKeys]))
    FileHandle.standardOutput.write(Data("\n".utf8))
} catch {
    let code = (error as? Refusal)?.code ?? "REFUSED"
    terminateRefused(code)
}
