// Offline public requirement preparation only. Never starts a process or accesses a key.
// Fixed C142_LIBRARY_VALIDATED read-only TEST image; its CDHash is distinct from its whole-file SHA256.
import Foundation
import CryptoKit
import LightweightCodeRequirements

private struct Refusal: Error { let code: String }
private let cdHash = "699d09eddd5d35655e4ab1887e268ee360592e10"
private let binaryHash = "7af4942b3bada15fc25f55124a69c576f368e17b84fd9ab81cf8fbe4f72a9eb0"
private func hash(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}
private func prepare() throws -> [String: Any] {
    guard #available(macOS 14.4, *) else { throw Refusal(code: "LAUNCH_REQUIREMENT_UNAVAILABLE") }
    #if !arch(arm64)
    throw Refusal(code: "ARM64_TEST_IMAGE_REQUIRED")
    #else
    let bytes = stride(from: 0, to: cdHash.count, by: 2).map { offset -> UInt8 in
        let start = cdHash.index(cdHash.startIndex, offsetBy: offset)
        return UInt8(cdHash[start..<cdHash.index(start, offsetBy: 2)], radix: 16)!
    }
    let requirement = try LaunchCodeRequirement.allOf { CodeDirectoryHash(Data(bytes)) }
    let first = Process()
    first.launchRequirement = requirement
    // Public NSTask property; the framework performs all encoding. No legacy csreq or custom DER.
    guard let data = first.launchRequirementData, !data.isEmpty, data.count <= 4096 else {
        throw Refusal(code: "PUBLIC_REQUIREMENT_ENCODING_UNAVAILABLE")
    }
    let second = Process()
    second.launchRequirementData = data
    guard let decoded = second.launchRequirement else { throw Refusal(code: "PUBLIC_REQUIREMENT_ROUNDTRIP_REFUSED") }
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    guard try encoder.encode(decoded) == encoder.encode(requirement), second.launchRequirementData == data,
          first.executableURL == nil, second.executableURL == nil, !first.isRunning, !second.isRunning else {
        throw Refusal(code: "PUBLIC_REQUIREMENT_ROUNDTRIP_REFUSED")
    }
    return ["schemaVersion": 1, "type": "k1-launch-requirement-public-preparation",
            "mode": "FIXED_C142_LIBRARY_VALIDATED_READONLY_TEST_IMAGE_ONLY", "architecture": "arm64", "minimumMacOS": "14.4",
            "codeDirectoryHash": cdHash, "codeDirectoryHashKind": "APPLE_CDHASH_SHA256_TRUNCATED_20_BYTES",
            "binarySha256": binaryHash, "launchRequirementBase64": data.base64EncodedString(),
            "launchRequirementSha256": hash(data), "launchRequirementBytes": data.count, "roundTripVerified": true,
            "targetImageExecuted": false, "nativeHelperInvoked": false, "keychainAccessed": false,
            "providerAdopted": false, "humanPresenceQualified": false, "executionAuthority": false,
            "claimAllowed": false, "productionDispatchQualified": false]
    #endif
}

do {
    guard CommandLine.arguments.count == 2, CommandLine.arguments[1] == "--prepare-readonly-test" else {
        throw Refusal(code: "PREPARATION_MODE_REQUIRED")
    }
    let result = try prepare()
    let output = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
    FileHandle.standardOutput.write(output); FileHandle.standardOutput.write(Data([10]))
} catch {
    let result: [String: Any] = ["refused": (error as? Refusal)?.code ?? "PUBLIC_REQUIREMENT_PREPARATION_REFUSED",
                               "targetImageExecuted": false, "executionAuthority": false, "claimAllowed": false]
    if let output = try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]) {
        FileHandle.standardError.write(output); FileHandle.standardError.write(Data([10]))
    }
    exit(78)
}
