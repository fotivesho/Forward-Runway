import Foundation

// Two-way sync with your account (the website's database), as plain rows.
//
// Every synced table is a set of rows by key. The phone keeps "base": the rows as the server last had them.
// A push sends only what differs from base (new or changed rows) and deletes only rows that were in base and
// are gone on the phone, so rows the phone never loaded (older history, things only the website edits) are
// never touched. A pull then makes the phone match the server and becomes the new base.

/// A JSON value, as the database sends and takes it.
public enum JSON: Codable, Hashable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSON])
    case object([String: JSON])

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSON].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSON].self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let b): try c.encode(b)
        case .number(let n):
            if n == n.rounded(), abs(n) < 9.0e15 { try c.encode(Int64(n)) } else { try c.encode(n) }
        case .string(let s): try c.encode(s)
        case .array(let a): try c.encode(a)
        case .object(let o): try c.encode(o)
        }
    }

    public var string: String? { if case .string(let s) = self { return s }; return nil }
    public var bool: Bool? { if case .bool(let b) = self { return b }; return nil }
    public var double: Double? { if case .number(let n) = self { return n }; return nil }
    /// Whole numbers; bigint columns can arrive as text.
    public var int: Int? {
        switch self {
        case .number(let n): return n.isFinite ? Int(n.rounded()) : nil
        case .string(let s): return Int(s)
        default: return nil
        }
    }
    public var object: [String: JSON]? { if case .object(let o) = self { return o }; return nil }
    public var array: [JSON]? { if case .array(let a) = self { return a }; return nil }
    public var isNull: Bool { self == .null }

    public init(_ v: String?) { self = v.map { .string($0) } ?? .null }
    public init(_ v: Int?) { self = v.map { .number(Double($0)) } ?? .null }
    public init(_ v: Bool) { self = .bool(v) }

    /// Any Codable value as JSON (e.g. a correction's value).
    public static func from<T: Encodable>(_ value: T) -> JSON {
        guard let data = try? JSONEncoder().encode(value), let json = try? JSONDecoder().decode(JSON.self, from: data) else { return .null }
        return json.droppingNulls
    }

    /// The value as a Codable type (nil if it doesn't fit).
    public func decode<T: Decodable>(_ type: T.Type) -> T? {
        guard let data = try? JSONEncoder().encode(self) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    /// Objects without their null fields (so "missing" and "null" compare equal).
    public var droppingNulls: JSON {
        switch self {
        case .object(let o): return .object(o.filter { !$0.value.isNull }.mapValues(\.droppingNulls))
        case .array(let a): return .array(a.map(\.droppingNulls))
        default: return self
        }
    }
}

public typealias SyncRow = [String: JSON]

public enum Sync {
    /// What a push sends for one table.
    public struct Changes: Equatable, Sendable {
        /// Rows to insert or update, as sent.
        public var upserts: [SyncRow] = []
        /// Base rows (as the server had them) to delete.
        public var deletes: [SyncRow] = []
        public var isEmpty: Bool { upserts.isEmpty && deletes.isEmpty }
        public init(upserts: [SyncRow] = [], deletes: [SyncRow] = []) {
            self.upserts = upserts
            self.deletes = deletes
        }
    }

    /// The push for one table: rows on the phone that differ from base, and base rows gone from the phone.
    /// `comparable` turns a base (server) row into the phone's shape before comparing (only the columns the
    /// phone keeps); `payload` builds what's sent from the phone's row and the base row (to keep fields the
    /// phone doesn't know about).
    public static func changes(
        local: [String: SyncRow],
        base: [String: SyncRow],
        comparable: (SyncRow) -> SyncRow = { $0 },
        payload: (SyncRow, SyncRow?) -> SyncRow = { local, _ in local }
    ) -> Changes {
        var out = Changes()
        for key in local.keys.sorted() {
            let row = local[key]!
            if let b = base[key], same(comparable(b), row) { continue }
            out.upserts.append(payload(row, base[key]))
        }
        for key in base.keys.sorted() where local[key] == nil {
            out.deletes.append(base[key]!)
        }
        return out
    }

    /// Rows equal, treating missing and null alike.
    public static func same(_ a: SyncRow, _ b: SyncRow) -> Bool {
        JSON.object(a).droppingNulls == JSON.object(b).droppingNulls
    }

    /// The row with only these columns (missing ones as null).
    public static func pick(_ row: SyncRow, _ columns: [String]) -> SyncRow {
        var out = SyncRow()
        for c in columns { out[c] = row[c] ?? .null }
        return out
    }

    /// A safety stop: a push that would delete most of a table that has real data is almost certainly a
    /// bug on the phone (or a half-loaded store), so it isn't sent.
    public static func looksLikeWipe(_ changes: Changes, baseCount: Int) -> Bool {
        baseCount >= 8 && changes.deletes.count * 2 > baseCount
    }

    /// Ids compare as the database writes them (lower case).
    public static func id(_ s: String) -> String { s.lowercased() }
    public static func id(_ s: String?) -> JSON { JSON(s.map(id)) }
}
