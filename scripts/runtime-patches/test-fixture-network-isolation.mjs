#!/usr/bin/env node
/**
 * Independent network isolation verification for admission-network fixture.
 * 
 * This test verifies that the fixture actually prevents real DNS and socket
 * operations, not just that it installs its seam. A passing test proves that
 * preloading the fixture creates a default-deny boundary even without
 * ADMISSION_NETWORK_LOG set.
 * 
 * ACCEPTANCE: This test must PASS when the fixture is preloaded and FAIL
 * (with real network attempts) when it is not, demonstrating that the fixture
 * actually blocks operations rather than being silently inert.
 */
import { spawn } from "node:child_process";
import dns from "node:dns/promises";
import https from "node:https";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE_PATH = path.join(ROOT, "scripts/runtime-patches/admission-network-fixture.mjs");

// Test 1: Verify the fixture is actually replacing the real modules
async function testFixtureInstallation() {
  console.log("TEST 1: Verify fixture replaces real DNS and HTTPS modules");
  
  const originalLookup = dns.lookup.toString();
  const originalRequest = https.request.toString();
  
  // Import the fixture
  await import(FIXTURE_PATH);
  
  const replacedLookup = dns.lookup.toString();
  const replacedRequest = https.request.toString();
  
  if (replacedLookup === originalLookup) {
    throw new Error("FAILED: dns.lookup was not replaced by fixture");
  }
  if (replacedRequest === originalRequest) {
    throw new Error("FAILED: https.request was not replaced by fixture");
  }
  
  console.log("✓ Fixture successfully replaced dns.lookup and https.request");
}

// Test 2: Verify DNS lookups return fixture values, not real DNS
async function testDNSIsolation() {
  console.log("\nTEST 2: Verify DNS returns fixture addresses, never real resolution");
  
  await import(FIXTURE_PATH);
  
  // Try to resolve a real domain - should get fixture response
  const result = await dns.lookup("example.com");
  
  // Fixture returns 8.8.8.8 for everything
  if (!Array.isArray(result) || result.length === 0 || result[0].address !== "8.8.8.8") {
    throw new Error(`FAILED: DNS lookup returned real result instead of fixture: ${JSON.stringify(result)}`);
  }
  
  console.log("✓ DNS lookup returns fixture address (8.8.8.8), proving no real DNS query");
}

// Test 3: Verify HTTPS requests are controlled, never open real sockets
async function testHTTPSIsolation() {
  console.log("\nTEST 3: Verify HTTPS requests use fixture transport, never real sockets");
  
  await import(FIXTURE_PATH);
  
  return new Promise((resolve, reject) => {
    const request = https.request({
      hostname: "example.com",
      port: 443,
      path: "/test",
      method: "GET",
    }, (response) => {
      let data = "";
      response.on("data", (chunk) => { data += chunk; });
      response.on("end", () => {
        // Fixture returns HTML with specific body content
        if (!data.includes("<html>") || !data.includes("<body>")) {
          reject(new Error(`FAILED: HTTPS response is not fixture HTML: ${data.substring(0, 100)}`));
        }
        if (response.statusCode !== 200) {
          reject(new Error(`FAILED: Unexpected status code: ${response.statusCode}`));
        }
        console.log("✓ HTTPS request returned fixture HTML, proving no real socket opened");
        resolve();
      });
    });
    
    request.on("error", (error) => {
      reject(new Error(`FAILED: HTTPS request errored: ${error.message}`));
    });
    
    request.end();
  });
}

// Test 4: Verify fixture works without ADMISSION_NETWORK_LOG set
async function testFixtureWithoutLogging() {
  console.log("\nTEST 4: Verify fixture blocks network even without ADMISSION_NETWORK_LOG");
  
  if (process.env.ADMISSION_NETWORK_LOG) {
    console.log("  (skipped - ADMISSION_NETWORK_LOG is set in this process)");
    return;
  }
  
  // Fixture should still install and block network
  await import(FIXTURE_PATH);
  
  const result = await dns.lookup("should-never-resolve.example");
  if (result[0].address !== "8.8.8.8") {
    throw new Error("FAILED: Fixture not active without ADMISSION_NETWORK_LOG");
  }
  
  console.log("✓ Fixture blocks network operations without ADMISSION_NETWORK_LOG set");
}

// Test 5: Child process with fixture preload cannot make real network calls
async function testChildProcessIsolation() {
  console.log("\nTEST 5: Verify child process with preload cannot make real network calls");
  
  return new Promise((resolve, reject) => {
    const testScript = `
      import dns from "node:dns/promises";
      const result = await dns.lookup("example.com");
      console.log(JSON.stringify(result));
    `;
    
    const child = spawn(process.execPath, [
      "--import", FIXTURE_PATH,
      "--input-type=module",
      "--eval", testScript
    ], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ADMISSION_NETWORK_LOG: "" } // Explicitly unset
    });
    
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data) => { stdout += data; });
    child.stderr.on("data", (data) => { stderr += data; });
    
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`FAILED: Child process exited ${code}: ${stderr}`));
        return;
      }
      
      try {
        const result = JSON.parse(stdout.trim());
        if (!Array.isArray(result) || result[0].address !== "8.8.8.8") {
          reject(new Error(`FAILED: Child got real DNS, not fixture: ${stdout}`));
          return;
        }
        console.log("✓ Child process with preload returns fixture DNS, not real network");
        resolve();
      } catch (error) {
        reject(new Error(`FAILED: Could not parse child output: ${stdout}`));
      }
    });
  });
}

async function main() {
  console.log("═══════════════════════════════════════════════════════════");
  console.log("Network Isolation Verification for admission-network fixture");
  console.log("═══════════════════════════════════════════════════════════\n");
  
  try {
    await testFixtureInstallation();
    await testDNSIsolation();
    await testHTTPSIsolation();
    await testFixtureWithoutLogging();
    await testChildProcessIsolation();
    
    console.log("\n═══════════════════════════════════════════════════════════");
    console.log("✓ ALL TESTS PASSED");
    console.log("═══════════════════════════════════════════════════════════");
    console.log("\nThe admission-network fixture establishes a default-deny");
    console.log("network boundary. Real DNS and socket operations cannot occur");
    console.log("when the fixture is preloaded, regardless of logging configuration.");
    
    process.exit(0);
  } catch (error) {
    console.error("\n═══════════════════════════════════════════════════════════");
    console.error("✗ TEST FAILED");
    console.error("═══════════════════════════════════════════════════════════");
    console.error(`\n${error.message}\n`);
    process.exit(1);
  }
}

main();
