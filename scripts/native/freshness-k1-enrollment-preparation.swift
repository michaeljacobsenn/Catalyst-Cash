// INACTIVE enrollment preparation. Public validation is not enrollment, custody or signing permission.
// Full source/binary identity belongs to a separately reviewed launcher/build record, outside this binary.
import Foundation
import Security
import LocalAuthentication
import CryptoKit
import Darwin

private let keyId = "catalystcash-k1-touchid-v1"
private let applicationTag = "com.catalystcash.freshness.k1.touchid.v1"
private let productionEnrollmentEnabled = false
private struct EnrollmentAdoption {
    let requestSha256: String
    let ownerPrincipalId: String
    let ownerEpoch: Int
    let ceremonyId: String
    let nonce: String
}
private let reviewedEnrollmentAdoptions: [EnrollmentAdoption] = []
private struct Refusal: Error { let code: String }
private func require(_ condition: Bool, _ code: String) throws {
    if !condition { throw Refusal(code: code) }
}
private func sha256(_ bytes: Data) -> String {
    SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
}
private func base64url(_ bytes: Data) -> String {
    bytes.base64EncodedString().replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}
private func matches(_ value: String, _ pattern: String) -> Bool {
    value.range(of: pattern, options: .regularExpression) != nil
}
private let requestFields = ["schemaVersion", "type", "keyId", "applicationTag", "ownerPrincipalId", "ownerEpoch", "ceremonyId", "nonce"]
private struct CeremonyRequest {
    let bytes: Data
    let owner: String
    let epoch: Int
    let ceremony: String
    let nonce: String
    init(_ bytes: Data) throws {
        try require(!bytes.isEmpty && bytes.count <= 4096, "INPUT_SIZE")
        guard let object = try JSONSerialization.jsonObject(with: bytes) as? [String: Any] else {
            throw Refusal(code: "REQUEST_SHAPE")
        }
        try require(Set(object.keys) == Set(requestFields), "REQUEST_SHAPE")
        func integer(_ key: String) throws -> Int {
            guard let value = object[key] as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(),
                  value.doubleValue >= 1, value.doubleValue <= 2147483647, value.doubleValue.rounded() == value.doubleValue else {
                throw Refusal(code: "REQUEST_INTEGER")
            }
            return value.intValue
        }
        func text(_ key: String) throws -> String {
            guard let value = object[key] as? String else { throw Refusal(code: "REQUEST_STRING") }
            return value
        }
        try require(try integer("schemaVersion") == 1 && text("type") == "k1-enrollment-candidate-request", "REQUEST_DOMAIN")
        try require(try text("keyId") == keyId && text("applicationTag") == applicationTag, "FIXED_KEY_REQUIRED")
        let owner = try text("ownerPrincipalId"), ceremony = try text("ceremonyId"), nonce = try text("nonce")
        try require(matches(owner, "^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
            && matches(ceremony, "^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$")
            && matches(nonce, "^[a-f0-9]{64}$"), "REQUEST_BINDING")
        let epoch = try integer("ownerEpoch")
        // Restricted ASCII permits exact encoding and rejects duplicate keys, escapes and alternate numbers.
        let canonical = "{" + requestFields.sorted().map { field in
            if field == "schemaVersion" { return "\"schemaVersion\":1" }
            if field == "ownerEpoch" { return "\"ownerEpoch\":" + String(epoch) }
            return "\"" + field + "\":\"" + (object[field] as? String ?? "") + "\""
        }.joined(separator: ",") + "}"
        try require(Data(canonical.utf8) == bytes, "CANONICAL_INPUT_REQUIRED")
        self.bytes = bytes; self.owner = owner; self.epoch = epoch; self.ceremony = ceremony; self.nonce = nonce
    }
    func requireAdoption(_ adoption: EnrollmentAdoption) throws {
        try require(sha256(bytes) == adoption.requestSha256 && owner == adoption.ownerPrincipalId
            && epoch == adoption.ownerEpoch && ceremony == adoption.ceremonyId && nonce == adoption.nonce, "CEREMONY_NOT_ADOPTED")
    }
}
private func readBoundedInput() throws -> Data {
    var bytes = Data()
    while let chunk = try FileHandle.standardInput.read(upToCount: 4097 - bytes.count), !chunk.isEmpty {
        bytes.append(chunk); try require(bytes.count <= 4096, "INPUT_SIZE")
    }
    return bytes
}
private func authorityFlags() -> [String: Any] {
    ["executionAuthority": false, "claimAllowed": false, "recordSigningAllowed": false,
     "custodyQualified": false, "humanPresenceQualified": false, "enrollmentAdopted": false,
     "externalBuildIdentityQualified": false]
}
private func publicPlan() -> [String: Any] {
    var value = authorityFlags()
    value.merge(["schemaVersion": 1, "type": "k1-enrollment-preparation", "status": "HOLD",
        "keyId": keyId, "applicationTag": applicationTag, "algorithm": "SecureEnclaveP256",
        "requestedAccessibility": "WhenUnlockedThisDeviceOnly",
        "requestedAccessControl": ["biometryCurrentSet", "privateKeyUsage"],
        "productionEnrollmentEnabled": productionEnrollmentEnabled, "reviewedAdoptionCount": reviewedEnrollmentAdoptions.count,
        "externalReviewedBuildRecordRequired": true, "existingKeyState": "NOT_INSPECTED",
        "deviceCapabilityState": "NOT_QUERIED", "ceremonyCandidate": NSNull(),
        "authenticationRequested": false, "keychainAccessed": false, "keyCreated": false, "signed": false],
        uniquingKeysWith: { _, new in new })
    return value
}
private func adoptedCeremony() throws -> EnrollmentAdoption {
    // Both fixed source gates precede stdin reads, LAContext, Keychain, authentication and creation.
    guard productionEnrollmentEnabled, reviewedEnrollmentAdoptions.count == 1 else {
        throw Refusal(code: "NOT_ADOPTED")
    }
    return reviewedEnrollmentAdoptions[0]
}

private func openPrivateDirectory(_ directory: String) throws -> (Int32, stat) {
    try require(!directory.isEmpty && directory.hasPrefix("/") && !directory.hasSuffix("/"), "CEREMONY_STORE_PATH")
    guard let resolved = realpath(directory, nil) else { throw Refusal(code: "CEREMONY_STORE_PATH") }
    defer { free(resolved) }
    try require(String(cString: resolved) == directory, "CEREMONY_STORE_PATH")
    let fd = open(directory, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
    try require(fd >= 0, "CEREMONY_STORE_OPEN")
    do {
        var info = stat(), named = stat()
        try require(fstat(fd, &info) == 0 && lstat(directory, &named) == 0
            && (info.st_mode & S_IFMT) == S_IFDIR && info.st_uid == getuid()
            && (info.st_mode & 0o077) == 0 && info.st_dev == named.st_dev && info.st_ino == named.st_ino,
            "CEREMONY_STORE_IDENTITY")
        return (fd, info)
    } catch { close(fd); throw error }
}
private func burnCeremony(_ request: CeremonyRequest, directory: String) throws {
    let (parent, before) = try openPrivateDirectory(directory)
    defer { close(parent) }
    let name = request.nonce + ".json"
    let fd = openat(parent, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    guard fd >= 0 else {
        throw Refusal(code: errno == EEXIST ? "CEREMONY_ALREADY_CONSUMED" : "CEREMONY_BURN_REFUSED")
    }
    // Exclusive creation consumes the nonce. Any later failure leaves the file, including partial bytes.
    // No authentication, key lookup or creation may happen before this write and both fsyncs complete.
    defer { close(fd) }
    try request.bytes.withUnsafeBytes { raw in
        var offset = 0
        while offset < raw.count {
            let count = write(fd, raw.baseAddress!.advanced(by: offset), raw.count - offset)
            if count < 0 && errno == EINTR { continue }
            try require(count > 0, "CEREMONY_BURN_AMBIGUOUS_RETAIN_FOR_REVIEW")
            offset += count
        }
    }
    try require(fsync(fd) == 0 && fsync(parent) == 0, "CEREMONY_BURN_AMBIGUOUS_RETAIN_FOR_REVIEW")
    var info = stat(), named = stat()
    try require(fstat(fd, &info) == 0 && fstatat(parent, name, &named, AT_SYMLINK_NOFOLLOW) == 0
        && (info.st_mode & S_IFMT) == S_IFREG && info.st_uid == getuid()
        && info.st_nlink == 1 && (info.st_mode & 0o077) == 0
        && info.st_size == request.bytes.count && info.st_dev == named.st_dev && info.st_ino == named.st_ino,
        "CEREMONY_BURN_AMBIGUOUS_RETAIN_FOR_REVIEW")
    let (afterFD, after) = try openPrivateDirectory(directory)
    defer { close(afterFD) }
    try require(after.st_dev == before.st_dev && after.st_ino == before.st_ino,
        "CEREMONY_BURN_AMBIGUOUS_RETAIN_FOR_REVIEW")
}
#if !K1_ENROLLMENT_BURN_TEST
private func productionCeremonyStore() throws -> String {
    guard let account = getpwuid(getuid()), let home = account.pointee.pw_dir else {
        throw Refusal(code: "CEREMONY_STORE_ACCOUNT")
    }
    // Fixed account path must already exist and be independently prepared; no HOME/environment override.
    return String(cString: home) + "/.config/catalystcash/catalog-control-v19-identities/k1-enrollment-ceremonies"
}

private func sameTagItems(_ context: LAContext) throws -> [[String: Any]] {
    // Do not filter by curve, token or private/public class: ANY matching key blocks initial creation.
    let query: [String: Any] = [kSecClass as String: kSecClassKey,
        kSecAttrApplicationTag as String: Data(applicationTag.utf8), kSecMatchLimit as String: kSecMatchLimitAll,
        kSecReturnAttributes as String: true, kSecUseAuthenticationContext as String: context]
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return [] }
    try require(status == errSecSuccess, "KEY_LOOKUP_REFUSED")
    guard let items = result as? [[String: Any]], !items.isEmpty else { throw Refusal(code: "KEY_LOOKUP_AMBIGUOUS") }
    return items
}
private func prepareFutureCandidate(_ request: CeremonyRequest) throws -> [String: Any] {
    // Unexecuted future ceremony. Even a successful public candidate never enrolls a helper or authorizes signing.
    let lookup = LAContext()
    lookup.interactionNotAllowed = true
    defer { lookup.invalidate() }
    try require(try sameTagItems(lookup).isEmpty, "EXISTING_KEY_REQUIRES_REVIEW")
    let context = LAContext()
    defer { context.invalidate() }
    context.touchIDAuthenticationAllowableReuseDuration = 0
    context.localizedFallbackTitle = ""
    let reason = "Prepare an unqualified CatalystCash K1 key candidate for ceremony " + request.ceremony
    var error: NSError?
    try require(context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        && context.biometryType == .touchID, "TOUCH_ID_UNAVAILABLE")
    let semaphore = DispatchSemaphore(value: 0)
    var authenticated = false
    context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { success, _ in
        authenticated = success; semaphore.signal()
    }
    try require(semaphore.wait(timeout: .now() + 45) == .success && authenticated, "BIOMETRIC_REFUSED")
    try require(try sameTagItems(lookup).isEmpty, "EXISTING_KEY_REQUIRES_REVIEW")
    var accessError: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        [.biometryCurrentSet, .privateKeyUsage], &accessError) else { throw Refusal(code: "ACCESS_CONTROL_REFUSED") }
    let parameters: [String: Any] = [kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeySizeInBits as String: 256, kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
        kSecPrivateKeyAttrs as String: [kSecAttrIsPermanent as String: true,
            kSecAttrApplicationTag as String: Data(applicationTag.utf8), kSecAttrAccessControl as String: access]]
    var creationError: Unmanaged<CFError>?
    guard let privateKey = SecKeyCreateRandomKey(parameters as CFDictionary, &creationError) else {
        // The OS may have persisted state even on failure. Never delete, replace or automatically retry.
        throw Refusal(code: "CREATION_AMBIGUOUS_RETAIN_FOR_REVIEW")
    }
    do {
        let items = try sameTagItems(lookup)
        try require(items.count == 1, "PERSISTED_CANDIDATE_AMBIGUOUS")
        guard let attributes = SecKeyCopyAttributes(privateKey) as? [String: Any] else {
            throw Refusal(code: "PERSISTED_CANDIDATE_ATTRIBUTES")
        }
        try require(attributes[kSecAttrTokenID as String] as? String == kSecAttrTokenIDSecureEnclave as String
            && attributes[kSecAttrKeyType as String] as? String == kSecAttrKeyTypeECSECPrimeRandom as String
            && (attributes[kSecAttrKeySizeInBits as String] as? NSNumber)?.intValue == 256
            && attributes[kSecAttrKeyClass as String] as? String == kSecAttrKeyClassPrivate as String,
            "PERSISTED_CANDIDATE_ATTRIBUTES")
        guard let publicKey = SecKeyCopyPublicKey(privateKey),
              let publicBytes = SecKeyCopyExternalRepresentation(publicKey, nil) as Data? else {
            throw Refusal(code: "PERSISTED_CANDIDATE_PUBLIC_KEY")
        }
        guard let label = attributes[kSecAttrApplicationLabel as String] as? Data, !label.isEmpty,
              let itemLabel = items[0][kSecAttrApplicationLabel as String] as? Data, label == itemLabel else {
            throw Refusal(code: "PERSISTED_CANDIDATE_IDENTITY")
        }
        let spki = try P256.Signing.PublicKey(x963Representation: publicBytes).derRepresentation
        var value = authorityFlags()
        value.merge(["schemaVersion": 1, "type": "k1-unqualified-enrollment-candidate", "status": "REVIEW_REQUIRED",
            "keyId": keyId, "applicationTag": applicationTag, "requestSha256": sha256(request.bytes),
            "publicSPKI": base64url(spki), "publicSPKISha256": sha256(spki),
            "requestedAccessibility": "WhenUnlockedThisDeviceOnly",
            "requestedAccessControl": ["biometryCurrentSet", "privateKeyUsage"],
            "authenticationRequested": true, "keychainAccessed": true, "keyCandidatePersisted": true,
            "signed": false, "limit": "Candidate metadata is not independently authenticated custody or enrollment proof."],
            uniquingKeysWith: { _, new in new })
        return value
    } catch {
        throw Refusal(code: "PERSISTED_CANDIDATE_AMBIGUOUS_RETAIN_FOR_REVIEW")
    }
}
do {
    guard CommandLine.arguments.count == 2 else { throw Refusal(code: "USAGE") }
    let output: [String: Any]
    switch CommandLine.arguments[1] {
    case "--plan", "--status":
        output = publicPlan()
    case "--validate":
        let request = try CeremonyRequest(readBoundedInput())
        var value = authorityFlags()
        value.merge(["schemaVersion": 1, "type": "k1-enrollment-request-shape-only",
            "requestSha256": sha256(request.bytes), "authenticationRequested": false,
            "keychainAccessed": false, "keyCreated": false, "signed": false],
            uniquingKeysWith: { _, new in new })
        output = value
    case "--enroll":
        let adoption = try adoptedCeremony()
        let request = try CeremonyRequest(readBoundedInput())
        try request.requireAdoption(adoption)
        try burnCeremony(request, directory: productionCeremonyStore())
        output = try prepareFutureCandidate(request)
    default:
        throw Refusal(code: "USAGE")
    }
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: output, options: [.sortedKeys]))
    FileHandle.standardOutput.write(Data("\n".utf8))
} catch {
    FileHandle.standardError.write(Data(("K1_ENROLLMENT_" + ((error as? Refusal)?.code ?? "REFUSED") + "\n").utf8))
    exit(78)
}

#else
// A separately compiled TEST executable excludes every LA/Keychain/key-generation function above.
// It exercises the identical durable burn only in an owned private canonical OS-TEMP directory.
do {
    try require(CommandLine.arguments.count == 3 && CommandLine.arguments[1] == "--test-burn", "TEST_USAGE")
    let directory = CommandLine.arguments[2]
    guard let tempPath = realpath(NSTemporaryDirectory(), nil) else { throw Refusal(code: "TEST_TEMP_REQUIRED") }
    defer { free(tempPath) }
    let temporary = String(cString: tempPath)
    try require(directory.hasPrefix(temporary + "/")
        && URL(fileURLWithPath: directory).deletingLastPathComponent().path == temporary
        && URL(fileURLWithPath: directory).lastPathComponent.hasPrefix("k1-enrollment-burn-TEST-"), "TEST_TEMP_REQUIRED")
    let request = try CeremonyRequest(readBoundedInput())
    try burnCeremony(request, directory: directory)
    var output = authorityFlags()
    output.merge(["schemaVersion": 1, "type": "k1-enrollment-burn-TEST_ONLY",
        "nonceConsumed": true, "requestSha256": sha256(request.bytes), "authenticationRequested": false,
        "keychainAccessed": false, "keyCreated": false, "signed": false], uniquingKeysWith: { _, new in new })
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: output, options: [.sortedKeys]))
    FileHandle.standardOutput.write(Data("\n".utf8))
} catch {
    FileHandle.standardError.write(Data(("K1_ENROLLMENT_" + ((error as? Refusal)?.code ?? "REFUSED") + "\n").utf8))
    exit(78)
}
#endif
