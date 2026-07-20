/**
 * FutureShield — Firestore-compatible shim over Supabase
 *
 * Lets existing modules (expenses, contests, sales, commissions) keep using
 * collection / doc / addDoc / updateDoc / onSnapshot while data lives in Postgres.
 *
 * Tables store the full Firestore document in `data` jsonb, plus indexed columns.
 */
(function (global) {
  "use strict";

  var CORE_TABLES = {
    closed_sales: "closed_sales",
    commission_rules: "commission_rules",
    expenses: "expenses",
    expense_heads: "expense_heads",
    contest_settings: "contest_settings",
  };

  function TimestampLike(date) {
    var d = date instanceof Date ? date : new Date(date);
    this._date = d;
    this.seconds = Math.floor(d.getTime() / 1000);
    this.nanoseconds = (d.getTime() % 1000) * 1e6;
  }
  TimestampLike.prototype.toDate = function () {
    return this._date;
  };
  TimestampLike.prototype.toMillis = function () {
    return this._date.getTime();
  };
  TimestampLike.prototype.valueOf = function () {
    return this._date.getTime();
  };

  function toTimestamp(v) {
    if (v == null) return null;
    if (typeof v.toDate === "function") return v;
    if (v instanceof Date) return new TimestampLike(v);
    if (typeof v === "object" && typeof v.seconds === "number") {
      return new TimestampLike(new Date(v.seconds * 1000));
    }
    var d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : new TimestampLike(d);
  }

  function reviveValue(v) {
    if (v == null) return v;
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
      var ts = toTimestamp(v);
      return ts || v;
    }
    if (Array.isArray(v)) return v.map(reviveValue);
    if (typeof v === "object") {
      if (v.__fs_ts && v.iso) return toTimestamp(v.iso);
      var out = {};
      Object.keys(v).forEach(function (k) {
        out[k] = reviveValue(v[k]);
      });
      return out;
    }
    return v;
  }

  function serializeValue(v) {
    if (v == null) return v;
    if (typeof v === "function") {
      return { __fs_ts: true, iso: new Date().toISOString() };
    }
    if (typeof v.toDate === "function") {
      return { __fs_ts: true, iso: v.toDate().toISOString() };
    }
    if (v instanceof Date) {
      return { __fs_ts: true, iso: v.toISOString() };
    }
    if (Array.isArray(v)) return v.map(serializeValue);
    if (typeof v === "object") {
      if (v.__deleteField) return undefined;
      var method = v._methodName || v.type || "";
      if (method === "serverTimestamp") {
        return { __fs_ts: true, iso: new Date().toISOString() };
      }
      if (method === "deleteField") return undefined;
      var out = {};
      Object.keys(v).forEach(function (k) {
        var sv = serializeValue(v[k]);
        if (sv !== undefined) out[k] = sv;
      });
      return out;
    }
    return v;
  }

  function stripUndefined(obj) {
    var clean = {};
    Object.keys(obj || {}).forEach(function (k) {
      if (obj[k] !== undefined) clean[k] = obj[k];
    });
    return clean;
  }

  function rowToDoc(row) {
    var payload = reviveValue(row.data || {});
    // Prefer indexed columns when payload lacks them
    [
      ["approvalStatus", "approval_status"],
      ["managerId", "manager_id"],
      ["advisorId", "advisor_id"],
      ["productCategory", "product_category"],
      ["premiumAmount", "premium_amount"],
      ["headId", "head_id"],
      ["paymentStatus", "payment_status"],
      ["monthKey", "month_key"],
      ["title", "title"],
      ["isActive", "is_active"],
      ["criteriaType", "criteria_type"],
    ].forEach(function (pair) {
      if (payload[pair[0]] == null && row[pair[1]] != null) {
        payload[pair[0]] = row[pair[1]];
      }
    });
    if (row.sale_date && !payload.saleDate) payload.saleDate = toTimestamp(row.sale_date);
    if (row.submitted_at && !payload.submittedAt) payload.submittedAt = toTimestamp(row.submitted_at);
    if (row.approved_at && !payload.approvedAt) payload.approvedAt = toTimestamp(row.approved_at);
    if (row.start_date && !payload.startDate) payload.startDate = toTimestamp(row.start_date);
    if (row.end_date && !payload.endDate) payload.endDate = toTimestamp(row.end_date);
    if (row.created_at && !payload.createdAt) payload.createdAt = toTimestamp(row.created_at);
    if (row.updated_at && !payload.updatedAt) payload.updatedAt = toTimestamp(row.updated_at);
    if (row.amount != null && payload.amount == null) payload.amount = Number(row.amount);
    if (row.name && !payload.name) payload.name = row.name;
    return payload;
  }

  function extractIndexed(table, data) {
    var d = data || {};
    if (table === "closed_sales") {
      return {
        approval_status: d.approvalStatus || null,
        manager_id: d.managerId || null,
        advisor_id: d.advisorId || null,
        product_category: d.productCategory || null,
        premium_amount: d.premiumAmount != null ? Number(d.premiumAmount) : null,
        sale_date: isoFrom(d.saleDate),
        submitted_at: isoFrom(d.submittedAt) || new Date().toISOString(),
        approved_at: isoFrom(d.approvedAt),
      };
    }
    if (table === "commission_rules") {
      return {
        product_category: d.productCategory || d.product || null,
      };
    }
    if (table === "expenses") {
      return {
        head_id: d.headId || null,
        amount: d.amount != null ? Number(d.amount) : null,
        approval_status: d.approvalStatus || null,
        payment_status: d.paymentStatus || null,
        month_key: d.monthKey || null,
      };
    }
    if (table === "expense_heads") {
      return { name: d.name || null };
    }
    if (table === "contest_settings") {
      return {
        title: d.title || null,
        is_active: d.isActive === true,
        criteria_type: d.criteriaType || null,
        start_date: isoFrom(d.startDate),
        end_date: isoFrom(d.endDate),
      };
    }
    return {};
  }

  function isoFrom(v) {
    if (v == null) return null;
    if (typeof v === "function") return new Date().toISOString();
    if (typeof v.toDate === "function") return v.toDate().toISOString();
    if (v instanceof Date) return v.toISOString();
    if (typeof v === "object" && v.__fs_ts && v.iso) return v.iso;
    if (typeof v === "object" && typeof v.seconds === "number") {
      return new Date(v.seconds * 1000).toISOString();
    }
    var d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  function makeId() {
    if (global.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "").slice(0, 20);
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function client() {
    return global.supabaseClient;
  }

  function requireClient() {
    var c = client();
    if (!c) throw new Error("[Supabase shim] client not initialized");
    return c;
  }

  function DocSnap(id, data) {
    this.id = id;
    this.exists = !!data;
    this._data = data || null;
  }
  DocSnap.prototype.data = function () {
    return this._data ? Object.assign({}, this._data) : undefined;
  };

  function QuerySnap(docs) {
    this.docs = docs || [];
    this.empty = !this.docs.length;
    this.size = this.docs.length;
  }
  QuerySnap.prototype.forEach = function (fn) {
    this.docs.forEach(fn);
  };

  function collection(_db, name) {
    var table = CORE_TABLES[name] || name;
    return { __kind: "collection", table: table, name: name, _filters: [], _order: null };
  }

  function doc(_db, nameOrRef, id) {
    if (typeof nameOrRef === "object" && nameOrRef.__kind === "collection") {
      return { __kind: "doc", table: nameOrRef.table, id: id };
    }
    var table = CORE_TABLES[nameOrRef] || nameOrRef;
    return { __kind: "doc", table: table, id: id };
  }

  function where(field, op, value) {
    return { __kind: "where", field: field, op: op, value: value };
  }

  function orderBy(field, dir) {
    return { __kind: "orderBy", field: field, dir: dir || "asc" };
  }

  function query(colRef) {
    var clauses = Array.prototype.slice.call(arguments, 1);
    var q = {
      __kind: "query",
      table: colRef.table,
      name: colRef.name,
      _filters: (colRef._filters || []).slice(),
      _order: colRef._order,
    };
    clauses.forEach(function (c) {
      if (!c) return;
      if (c.__kind === "where") q._filters.push(c);
      if (c.__kind === "orderBy") q._order = c;
    });
    return q;
  }

  function fieldPathToColumn(table, field) {
    var map = {
      approvalStatus: "approval_status",
      managerId: "manager_id",
      advisorId: "advisor_id",
      productCategory: "product_category",
      premiumAmount: "premium_amount",
      saleDate: "sale_date",
      submittedAt: "submitted_at",
      approvedAt: "approved_at",
      headId: "head_id",
      paymentStatus: "payment_status",
      monthKey: "month_key",
      isActive: "is_active",
      criteriaType: "criteria_type",
      startDate: "start_date",
      endDate: "end_date",
      createdAt: "created_at",
      updatedAt: "updated_at",
      name: "name",
      title: "title",
      amount: "amount",
    };
    return map[field] || null;
  }

  async function runSelect(ref) {
    var sb = requireClient();
    var table = ref.table;
    var q = sb.from(table).select("*");
    (ref._filters || []).forEach(function (f) {
      var col = fieldPathToColumn(table, f.field);
      if (!col) {
        // JSON fallback filter applied client-side after fetch
        return;
      }
      if (f.op === "==") q = q.eq(col, f.value);
      else if (f.op === "!=") q = q.neq(col, f.value);
      else if (f.op === ">") q = q.gt(col, f.value);
      else if (f.op === ">=") q = q.gte(col, f.value);
      else if (f.op === "<") q = q.lt(col, f.value);
      else if (f.op === "<=") q = q.lte(col, f.value);
    });
    if (ref._order) {
      var ocol = fieldPathToColumn(table, ref._order.field) || "created_at";
      q = q.order(ocol, { ascending: ref._order.dir !== "desc" });
    }
    var res = await q;
    if (res.error) throw res.error;
    var rows = res.data || [];
    // Client-side filters for jsonb-only fields
    (ref._filters || []).forEach(function (f) {
      if (fieldPathToColumn(table, f.field)) return;
      rows = rows.filter(function (row) {
        var docData = rowToDoc(row);
        var val = docData[f.field];
        if (f.op === "==") return val === f.value;
        if (f.op === "!=") return val !== f.value;
        return true;
      });
    });
    return new QuerySnap(
      rows.map(function (row) {
        return new DocSnap(row.id, rowToDoc(row));
      })
    );
  }

  async function getDocs(ref) {
    return runSelect(ref.__kind === "collection" ? ref : ref);
  }

  async function getDoc(docRef) {
    var sb = requireClient();
    var res = await sb.from(docRef.table).select("*").eq("id", docRef.id).maybeSingle();
    if (res.error) throw res.error;
    if (!res.data) return new DocSnap(docRef.id, null);
    return new DocSnap(res.data.id, rowToDoc(res.data));
  }

  async function addDoc(colRef, data) {
    var sb = requireClient();
    var id = makeId();
    var payload = stripUndefined(serializeValue(data));
    var row = Object.assign(
      { id: id, data: payload },
      extractIndexed(colRef.table, reviveValue(payload))
    );
    var res = await sb.from(colRef.table).insert(row).select().single();
    if (res.error) throw res.error;
    return { id: res.data.id };
  }

  async function setDoc(docRef, data, opts) {
    var sb = requireClient();
    var merge = opts && opts.merge;
    var payload = stripUndefined(serializeValue(data));
    if (merge) {
      var existing = await getDoc(docRef);
      var merged = Object.assign({}, existing.data() || {}, reviveValue(payload));
      payload = stripUndefined(serializeValue(merged));
    }
    var row = Object.assign(
      { id: docRef.id, data: payload },
      extractIndexed(docRef.table, reviveValue(payload))
    );
    var res = await sb.from(docRef.table).upsert(row).select().single();
    if (res.error) throw res.error;
  }

  async function updateDoc(docRef, patch) {
    var existing = await getDoc(docRef);
    if (!existing.exists) throw new Error("Document not found: " + docRef.id);
    var current = existing.data() || {};
    var serializedPatch = serializeValue(patch);
    Object.keys(serializedPatch || {}).forEach(function (k) {
      if (serializedPatch[k] === undefined) delete current[k];
      else current[k] = reviveValue(serializedPatch[k]);
    });
    // deleteField markers (shim + Firebase FieldValue)
    Object.keys(patch || {}).forEach(function (k) {
      var v = patch[k];
      if (
        v &&
        (v.__deleteField || v._methodName === "deleteField" || v.type === "deleteField")
      ) {
        delete current[k];
      }
    });
    await setDoc(docRef, current, { merge: false });
  }

  async function deleteDoc(docRef) {
    var sb = requireClient();
    var res = await sb.from(docRef.table).delete().eq("id", docRef.id);
    if (res.error) throw res.error;
  }

  function serverTimestamp() {
    return function serverTimestampFn() {
      return new Date();
    };
  }

  function deleteField() {
    return { __deleteField: true };
  }

  function onSnapshot(ref, onNext, onError) {
    var cancelled = false;
    var channel = null;

    function emit() {
      runSelect(ref.__kind === "doc" ? null : ref)
        .then(function (snap) {
          if (!cancelled) onNext(snap);
        })
        .catch(function (err) {
          if (!cancelled && onError) onError(err);
          else if (!cancelled) console.error("[Supabase shim] onSnapshot", err);
        });
    }

    if (ref.__kind === "doc") {
      getDoc(ref)
        .then(function (snap) {
          if (!cancelled) onNext(snap);
        })
        .catch(function (err) {
          if (!cancelled && onError) onError(err);
        });
    } else {
      emit();
    }

    try {
      var sb = requireClient();
      var table = ref.table;
      channel = sb
        .channel("fs-" + table + "-" + Math.random().toString(36).slice(2))
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: table },
          function () {
            if (ref.__kind === "doc") {
              getDoc(ref).then(function (snap) {
                if (!cancelled) onNext(snap);
              });
            } else {
              emit();
            }
          }
        )
        .subscribe();
    } catch (err) {
      console.warn("[Supabase shim] realtime unavailable, polling every 8s", err);
      var timer = setInterval(function () {
        if (cancelled) return clearInterval(timer);
        if (ref.__kind === "doc") {
          getDoc(ref).then(function (snap) {
            if (!cancelled) onNext(snap);
          });
        } else emit();
      }, 8000);
      return function unsubscribe() {
        cancelled = true;
        clearInterval(timer);
      };
    }

    return function unsubscribe() {
      cancelled = true;
      if (channel && client()) {
        try {
          client().removeChannel(channel);
        } catch (_) {}
      }
    };
  }

  /**
   * Build a Firestore-like { db, fs } pair for initContestManagement / initExpenseManagement.
   */
  global.createSupabaseFirestoreShim = function createSupabaseFirestoreShim() {
    var db = { __supabase: true };
    var fs = {
      collection: collection,
      doc: doc,
      addDoc: addDoc,
      setDoc: setDoc,
      updateDoc: updateDoc,
      deleteDoc: deleteDoc,
      getDoc: getDoc,
      getDocs: getDocs,
      onSnapshot: onSnapshot,
      query: query,
      where: where,
      orderBy: orderBy,
      serverTimestamp: serverTimestamp,
      deleteField: deleteField,
      Timestamp: TimestampLike,
    };
    return { db: db, fs: fs };
  };

  global.FS_SUPABASE_CORE_COLLECTIONS = Object.keys(CORE_TABLES);
})(typeof window !== "undefined" ? window : globalThis);
