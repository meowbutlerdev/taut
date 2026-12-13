import Foundation
import XCTest
@testable import TautFormat

final class ConformanceTests: XCTestCase {
    private func conformanceRootURL() -> URL {
        // packages/swift/Tests/TautFormatTests/ConformanceTests.swift -> ../../../../spec/conformance
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("spec/conformance", isDirectory: true)
    }

    private func loadJSONFixtureFiles(subdir: String) throws -> [(file: String, cases: [TautValue])] {
        let dir = conformanceRootURL().appendingPathComponent(subdir, isDirectory: true)
        let files = try FileManager.default.contentsOfDirectory(atPath: dir.path)
            .filter { $0.hasSuffix(".json") }
            .sorted()
        var results: [(String, [TautValue])] = []
        for file in files {
            let data = try Data(contentsOf: dir.appendingPathComponent(file))
            let doc = try TautValue.fromJSONData(data)
            guard case .object(let root) = doc, case .array(let cases) = root["cases"] else {
                XCTFail("Invalid fixture structure in \(subdir)/\(file)")
                continue
            }
            results.append((file, cases))
        }
        return results
    }

    private func getString(_ obj: [String: TautValue], _ key: String) -> String? {
        if case .string(let s) = obj[key] { return s }
        return nil
    }

    private func getBool(_ obj: [String: TautValue], _ key: String) -> Bool? {
        if case .bool(let b) = obj[key] { return b }
        return nil
    }

    func testValidConformanceVectors() throws {
        var total = 0
        for (file, cases) in try loadJSONFixtureFiles(subdir: "valid") {
            for caseVal in cases {
                guard case .object(let tc) = caseVal,
                      let id = getString(tc, "id"),
                      let input = getString(tc, "input"),
                      let expected = tc["expected"] else {
                    XCTFail("Malformed valid case in \(file)")
                    continue
                }
                total += 1
                let actual = try Taut.parseCore(input)
                XCTAssertEqual(actual, expected, "valid/\(file) [\(id)] failed")
            }
        }
        XCTAssertGreaterThanOrEqual(total, 40)
    }

    func testInvalidConformanceVectors() throws {
        var total = 0
        for (file, cases) in try loadJSONFixtureFiles(subdir: "invalid") {
            for caseVal in cases {
                guard case .object(let tc) = caseVal,
                      let id = getString(tc, "id"),
                      let input = getString(tc, "input") else {
                    XCTFail("Malformed invalid case in \(file)")
                    continue
                }
                total += 1
                XCTAssertThrowsError(try Taut.parseCore(input), "invalid/\(file) [\(id)] should throw")
            }
        }
        XCTAssertGreaterThanOrEqual(total, 20)
    }

    func testRoundtripConformanceVectors() throws {
        var total = 0
        for (file, cases) in try loadJSONFixtureFiles(subdir: "roundtrip") {
            for caseVal in cases {
                guard case .object(let tc) = caseVal,
                      let id = getString(tc, "id"),
                      let jsonVal = tc["json"] else {
                    XCTFail("Malformed roundtrip case in \(file)")
                    continue
                }
                total += 1
                let serialized = try Taut.stringify(jsonVal)
                if let canonical = getString(tc, "canonical") {
                    XCTAssertEqual(serialized, canonical, "roundtrip/\(file) [\(id)] canonical mismatch")
                }
                if getBool(tc, "expectInterning") == true,
                   case .array(let interned) = tc["internedStrings"] {
                    for item in interned {
                        if case .string(let s) = item {
                            let full = Array(TautHash.fnv1a64Base36(s))
                            let hash4 = String(full[1..<5])
                            let expectedDef = "$\(hash4) \(TautFormatting.quoteString(s))\n"
                            XCTAssertTrue(
                                serialized.contains(expectedDef),
                                "roundtrip/\(file) [\(id)] expected interning def \(expectedDef)"
                            )
                        }
                    }
                }
                let reparsed = try Taut.parseCore(serialized)
                XCTAssertEqual(reparsed, jsonVal, "roundtrip/\(file) [\(id)] roundtrip value mismatch")
                XCTAssertEqual(try Taut.stringify(reparsed), serialized, "roundtrip/\(file) [\(id)] idempotence mismatch")

                if let nonCanonical = getString(tc, "nonCanonicalInput"),
                   let canonical = getString(tc, "canonical") {
                    XCTAssertEqual(try Taut.format(nonCanonical), canonical, "roundtrip/\(file) [\(id)] format mismatch")
                }
            }
        }
        XCTAssertGreaterThanOrEqual(total, 25)
    }

    func testTruncationConformanceVectors() throws {
        var total = 0
        for (file, cases) in try loadJSONFixtureFiles(subdir: "truncation") {
            for caseVal in cases {
                guard case .object(let tc) = caseVal,
                      let id = getString(tc, "id"),
                      let input = getString(tc, "input"),
                      case .object(let exp) = tc["expected"] else {
                    XCTFail("Malformed truncation case in \(file)")
                    continue
                }
                total += 1
                let res = Taut.recover(input)
                if getBool(exp, "expectError") == true {
                    XCTAssertNotNil(res.error, "truncation/\(file) [\(id)] expected error")
                    XCTAssertFalse(res.truncated, "truncation/\(file) [\(id)] expected truncated=false on error")
                } else {
                    XCTAssertNil(res.error, "truncation/\(file) [\(id)] unexpected error: \(String(describing: res.error))")
                    XCTAssertEqual(res.truncated, getBool(exp, "truncated"), "truncation/\(file) [\(id)] truncated mismatch")
                    let expectedActive: String? = (exp["activeSection"] == .null) ? nil : getString(exp, "activeSection")
                    XCTAssertEqual(res.activeSection, expectedActive, "truncation/\(file) [\(id)] activeSection mismatch")
                    let expectedVal: TautValue? = (exp["value"] == .null) ? nil : exp["value"]
                    XCTAssertEqual(res.value, expectedVal, "truncation/\(file) [\(id)] value mismatch")
                }
            }
        }
        XCTAssertGreaterThanOrEqual(total, 5)
    }

    func testLayer2ConformanceVectors() throws {
        var total = 0
        for (file, cases) in try loadJSONFixtureFiles(subdir: "layer2") {
            for caseVal in cases {
                guard case .object(let tc) = caseVal,
                      let id = getString(tc, "id"),
                      let kind = getString(tc, "kind") else {
                    XCTFail("Malformed layer2 case in \(file)")
                    continue
                }
                total += 1
                if kind == "envelope" {
                    let input = getString(tc, "input")!
                    let res = try Taut.parse(input)
                    XCTAssertEqual(res.truncated, getBool(tc, "expectedTruncated"), "layer2/\(file) [\(id)] truncated")
                    XCTAssertEqual(res.data, tc["expectedData"], "layer2/\(file) [\(id)] data")
                    if case .object(let expMeta) = tc["expectedMeta"] {
                        if case .number(let v) = expMeta["v"] { XCTAssertEqual(res.meta.v, v) }
                        if case .string(let s) = expMeta["schema"] { XCTAssertEqual(res.meta.schema, s) }
                        if case .object(let cnt) = expMeta["count"] {
                            var expectedCounts: [String: Int] = [:]
                            for (k, v) in cnt {
                                if case .number(let n) = v { expectedCounts[k] = Int(n) }
                            }
                            XCTAssertEqual(res.meta.count, expectedCounts)
                        }
                    }
                } else if kind == "patch" {
                    let base = tc["base"]!
                    let patch = getString(tc, "patch")!
                    let patched = try Taut.applyPatch(base, patch: patch)
                    XCTAssertEqual(patched, tc["expected"], "layer2/\(file) [\(id)] patch mismatch")
                } else if kind == "blob" {
                    let input = getString(tc, "input")!
                    let res = try Taut.parse(input)
                    let actualJSON = try TautValue.fromJSONData(try res.data.toJSONData())
                    XCTAssertEqual(actualJSON, tc["expectedData"], "layer2/\(file) [\(id)] blob data mismatch")
                    XCTAssertThrowsError(try Taut.parseCore(input), "layer2/\(file) [\(id)] blob must fail in core mode")
                }
            }
        }
        XCTAssertGreaterThanOrEqual(total, 4)
    }

    func testCodableJSONBridgeAndDualRead() throws {
        struct SampleItem: Codable, Equatable {
            let id: Int
            let keyword: String
            let content: String
            let createdAt: Date
            let isPinned: Bool
            let note: String?
        }

        let date = Date(timeIntervalSince1970: 1_734_000_000)
        let original = [
            SampleItem(id: 1, keyword: ";sig", content: "Line 1\nLine 2\n한국어 🚀", createdAt: date, isPinned: true, note: nil),
            SampleItem(id: 2, keyword: ";addr", content: "Seoul, South Korea", createdAt: date, isPinned: false, note: "NO"),
        ]

        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let jsonData = try encoder.encode(original)

        // 1. JSON -> TAUT -> JSON -> Codable lossless roundtrip
        let tautData = try Taut.fromJSONData(jsonData)
        let tautString = try XCTUnwrap(String(data: tautData, encoding: .utf8))
        XCTAssertTrue(tautString.hasSuffix("@.\n"))

        let restoredFromTautJSON = try Taut.decodeDualJSONData(tautData)
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let decodedFromTaut = try decoder.decode([SampleItem].self, from: restoredFromTautJSON)
        XCTAssertEqual(decodedFromTaut, original)

        // 2. Legacy JSON fallback via decodeDualJSONData
        let restoredFromLegacyJSON = try Taut.decodeDualJSONData(jsonData)
        let decodedFromLegacy = try decoder.decode([SampleItem].self, from: restoredFromLegacyJSON)
        XCTAssertEqual(decodedFromLegacy, original)
    }
}
