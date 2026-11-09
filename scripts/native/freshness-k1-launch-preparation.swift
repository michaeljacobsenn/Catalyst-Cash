// Offline public requirement preparation only. Never starts a process or accesses a key.
// Fixed C142 TEST profile and prospective public identity encoding; neither authenticates or launches an image.
import Foundation
import CryptoKit
import LightweightCodeRequirements

private struct Refusal: Error { let code: String }
private let fixedCDHash = "699d09eddd5d35655e4ab1887e268ee360592e10"
private let fixedBinaryHash = "7af4942b3bada15fc25f55124a69c576f368e17b84fd9ab81cf8fbe4f72a9eb0"
private func hash(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}
private func prepare(cdHash: String, binaryHash: String, mode: String) throws -> [String: Any] {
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
            "mode": mode, "architecture": "arm64", "minimumMacOS": "14.4",
            "codeDirectoryHash": cdHash, "codeDirectoryHashKind": "APPLE_CDHASH_SHA256_TRUNCATED_20_BYTES",
            "binarySha256": binaryHash, "launchRequirementBase64": data.base64EncodedString(),
            "launchRequirementSha256": hash(data), "launchRequirementBytes": data.count, "roundTripVerified": true,
            "targetImageExecuted": false, "nativeHelperInvoked": false, "keychainAccessed": false,
            "providerAdopted": false, "humanPresenceQualified": false, "executionAuthority": false,
            "claimAllowed": false, "productionDispatchQualified": false]
    #endif
}

do {
    let args = CommandLine.arguments
    let cdHash: String, binaryHash: String, mode: String
    if args.count == 2, args[1] == "--prepare-readonly-test" {
        cdHash = fixedCDHash; binaryHash = fixedBinaryHash
        mode = "FIXED_C142_LIBRARY_VALIDATED_READONLY_TEST_IMAGE_ONLY"
    } else if args.count == 4, args[1] == "--prepare-public-image" {
        // Public identity bytes only. No path, environment, source adoption or target executable is accepted.
        guard args[2].utf8.count == 40, args[2].range(of: "^[a-f0-9]{40}$", options: .regularExpression) != nil,
              args[3].utf8.count == 64, args[3].range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else {
            throw Refusal(code: "PUBLIC_IMAGE_IDENTITY_REQUIRED")
        }
        cdHash = args[2]; binaryHash = args[3]
        mode = "PUBLIC_IMAGE_IDENTITY_ONLY_NOT_ADOPTION"
    } else {
        throw Refusal(code: "PREPARATION_MODE_REQUIRED")
    }
    var result = try prepare(cdHash: cdHash, binaryHash: binaryHash, mode: mode)
    if mode == "PUBLIC_IMAGE_IDENTITY_ONLY_NOT_ADOPTION" { result["inputIdentityAuthenticated"] = false }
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
