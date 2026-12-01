
import { auth, db } from "./firebase-config.js";

import {
    signInWithEmailAndPassword,
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

import {
    collection,
    doc,
    getDoc,
    getDocs,
    setDoc,
    addDoc,
    updateDoc,
    deleteDoc,
    writeBatch,
    runTransaction
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// ==========================================
// GLOBAL VARIABLES
// ==========================================

const $ = id => document.getElementById(id);

let currentUser = null;
let isAdmin = false;

let members = [];
let contributions = [];
let pending = [];
let mahalluPayments = [];

let settings = {
    monthlyRate: 200,
    startYear: 2017,
    cashHolder: "Ahmed Bathisha"
};

const months = [
    "Jan", "Feb", "Mar", "Apr",
    "May", "Jun", "Jul", "Aug",
    "Sep", "Oct", "Nov", "Dec"
];

const currentYear = new Date().getFullYear();

const money = value =>
    "₹" + Number(value || 0).toLocaleString("en-IN", {
        maximumFractionDigits: 2
    });

const sum = (items, field = "amount") =>
    items.reduce((total, item) =>
        total + Number(item[field] || 0), 0);

const escapeHTML = value =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);

function memberName(id) {
    return members.find(m => m.id === id)?.name
        || "Unknown Member";
}

function toast(message) {
    $("toast").textContent = message;
    $("toast").classList.remove("hidden");

    clearTimeout(toast.timer);

    toast.timer = setTimeout(() => {
        $("toast").classList.add("hidden");
    }, 3500);
}

function requireAdmin() {
    if (!isAdmin) {
        throw new Error("Admin access required.");
    }
}

async function perform(action) {
    try {
        await action();
    } catch (error) {
        console.error(error);
        toast(error.message || "Operation failed.");
    }
}

// ==========================================
// LOGIN & AUTHENTICATION
// ==========================================

$("loginForm").addEventListener("submit", async e => {

    e.preventDefault();

    $("loginBtn").disabled = true;
    $("loginBtn").textContent = "Signing in...";
    $("loginMessage").textContent = "";

    try {

        let loginEmail = $("email").value.trim();

if (loginEmail.toLowerCase() === "gccktlm") {
    loginEmail = "gccktlm@example.com";
}

await signInWithEmailAndPassword(
    auth,
    loginEmail,
    $("password").value
);

    } catch (error) {

        $("loginMessage").textContent =
            "Unable to sign in. Check email and password.";

        console.error(error);

    } finally {

        $("loginBtn").disabled = false;
        $("loginBtn").textContent = "Sign In";

    }
});

onAuthStateChanged(auth, async user => {

    $("app").classList.add("hidden");

    if (!user) {

        currentUser = null;
        isAdmin = false;

        members = [];
        contributions = [];
        pending = [];
        mahalluPayments = [];

        $("loginPage").classList.remove("hidden");
        return;
    }

    try {

        currentUser = user;

        const adminDoc = await getDoc(
            doc(db, "admins", user.uid)
        );

        isAdmin = adminDoc.exists();

        if (!isAdmin) {

            const accessDoc = await getDoc(
                doc(db, "memberAccess", user.uid)
            );

            if (!accessDoc.exists()) {

                await signOut(auth);

                $("loginMessage").textContent =
                    "Your account is not approved.";

                return;
            }
        }

        await loadAllData();

        if (auth.currentUser?.uid !== user.uid) {
            return;
        }

        $("userRole").textContent =
            isAdmin ? "Administrator" : "Member";

        document.querySelectorAll(".admin-only")
            .forEach(element => {

                element.classList.toggle(
                    "hidden", !isAdmin
                );

            });

        $("loginPage").classList.add("hidden");
        $("app").classList.remove("hidden");

        showPage("dashboard");

    } catch (error) {

        console.error(error);

        await signOut(auth);

        $("loginMessage").textContent =
            "Unable to load account. Check Firebase rules.";

    }
});

$("logoutBtn").addEventListener("click", async () => {

    closeModal();

    await signOut(auth);

    $("loginForm").reset();
    $("loginMessage").textContent = "";

});

// ==========================================
// NAVIGATION
// ==========================================

document.querySelectorAll(".nav-btn")
    .forEach(button => {

        button.addEventListener("click", () => {
            showPage(button.dataset.page);
        });

    });

function showPage(page) {

    if (page === "admin" && !isAdmin) {
        return;
    }

    document.querySelectorAll(".page")
        .forEach(element => {
            element.classList.remove("active");
        });

    document.querySelectorAll(".nav-btn")
        .forEach(button => {
            button.classList.toggle(
                "active",
                button.dataset.page === page
            );
        });

    $(page).classList.add("active");

    const titles = {
        dashboard: "Dashboard",
        members: "Members",
        accounts: "Monthly Accounts",
        pending: "Pending List",
        payments: "Mahallu Payments",
        reports: "Reports",
        admin: "Administration"
    };

    $("pageTitle").textContent = titles[page];

    $("sidebar").classList.remove("open");

    if (page === "reports") {
        renderReport();
    }
}

$("menuBtn").addEventListener("click", () => {
    $("sidebar").classList.toggle("open");
});

// ==========================================
// FIRESTORE DATA
// ==========================================

async function readCollection(name) {

    const snapshot = await getDocs(
        collection(db, name)
    );

    return snapshot.docs.map(item => ({
        ...item.data(),
        id: item.id
    }));
}

async function loadAllData() {

    const result = await Promise.all([

        readCollection("members"),
        readCollection("contributions"),
        readCollection("pending"),
        readCollection("mahalluPayments"),
        getDoc(doc(db, "settings", "general"))

    ]);

    members = result[0];
    contributions = result[1];
    pending = result[2];
    mahalluPayments = result[3];

    if (result[4].exists()) {
        settings = {
            ...settings,
            ...result[4].data()
        };
    }

    members.sort((a, b) =>
        Number(a.order || 0) -
        Number(b.order || 0) ||
        a.name.localeCompare(b.name)
    );

    initializeYears();
    renderAll();
}

function renderAll() {

    renderDashboard();
    renderMembers();
    renderAccounts();
    renderPending();
    renderPayments();
    renderReport();

}

// ==========================================
// YEAR FILTERS
// ==========================================

function initializeYears() {

    const years = [];

    const lastYear = Math.max(
        currentYear,
        2026,
        ...contributions.map(c => Number(c.year)),
        ...pending.map(p => Number(p.year))
    );

    for (let y = 2017; y <= lastYear; y++) {
        years.push(y);
    }

    [
        "accountsYear",
        "pendingYear",
        "reportYear"
    ].forEach(id => {

        const element = $(id);
        const oldValue = element.value;

        element.innerHTML =
            id === "accountsYear"
                ? ""
                : '<option value="">All Years</option>';

        years.slice().reverse().forEach(year => {

            element.innerHTML +=
                `<option value="${year}">
                    ${year}
                </option>`;

        });

        if ([...element.options].some(
            option => option.value === oldValue
        )) {
            element.value = oldValue;
        } else {
            element.value =
                id === "accountsYear"
                    ? String(currentYear)
                    : "";
        }

    });
}

// ==========================================
// DASHBOARD
// ==========================================

function getTotals() {

    const totalCollection = sum(contributions);
    const totalPaid = sum(mahalluPayments);
    const totalPending = sum(pending);

    const pendingMembers = new Set(
        pending.filter(p => Number(p.amount) > 0)
            .map(p => p.memberId)
    ).size;

    return {
        totalCollection,
        totalPaid,
        totalPending,
        pendingMembers,
        cashBalance: totalCollection - totalPaid
    };
}

function getYearSummary(year) {

    return {

        collection: sum(
            contributions.filter(c =>
                Number(c.year) === Number(year)
            )
        ),

        pending: sum(
            pending.filter(p =>
                Number(p.year) === Number(year)
            )
        ),

        paid: sum(
            mahalluPayments.filter(p =>
                Number(p.date.slice(0, 4)) ===
                Number(year)
            )
        )

    };
}

function renderDashboard() {

    const totals = getTotals();

    $("totalCollection").textContent =
        money(totals.totalCollection);

    $("totalPaid").textContent =
        money(totals.totalPaid);

    $("cashBalance").textContent =
        money(totals.cashBalance);

    $("totalPending").textContent =
        money(totals.totalPending);

    $("totalMembers").textContent =
        members.length;

    $("pendingMembers").textContent =
        totals.pendingMembers;

    const lastYear = Math.max(
        currentYear,
        2026,
        ...contributions.map(c => Number(c.year)),
        ...pending.map(p => Number(p.year))
    );

    let html = "";

    for (let year = 2017; year <= lastYear; year++) {

        const data = getYearSummary(year);

        html += `
            <tr>
                <td>${year}</td>
                <td>${money(data.collection)}</td>
                <td>${money(data.pending)}</td>
                <td>${money(data.paid)}</td>
            </tr>
        `;
    }

    html += `
        <tr>
            <th>Total</th>
            <th>${money(totals.totalCollection)}</th>
            <th>${money(totals.totalPending)}</th>
            <th>${money(totals.totalPaid)}</th>
        </tr>
    `;

    $("yearSummaryBody").innerHTML = html;
}

// ==========================================
// MEMBER DIRECTORY
// ==========================================

function renderMembers() {

    const search =
        $("memberSearch").value.toLowerCase();

    const status = $("memberStatus").value;

    const filtered = members.filter(member =>

        member.name.toLowerCase().includes(search)
        &&
        (!status || member.status === status)

    );

    $("membersBody").innerHTML = filtered.map(
        (member, index) => {

            const paid = sum(
                contributions.filter(c =>
                    c.memberId === member.id
                )
            );

            const due = sum(
                pending.filter(p =>
                    p.memberId === member.id
                )
            );

            return `
                <tr>
                    <td>${index + 1}</td>
                    <td>${escapeHTML(member.name)}</td>
                    <td>${escapeHTML(member.status)}</td>
                    <td>${money(paid)}</td>
                    <td>${money(due)}</td>
                    <td>
                        ${isAdmin ? `
                            <button data-action="editMember"
                                data-id="${escapeHTML(member.id)}">
                                Edit
                            </button>
                        ` : "—"}
                    </td>
                </tr>
            `;

        }
    ).join("") || `
        <tr>
            <td colspan="6">No members found.</td>
        </tr>
    `;
}

$("memberSearch").addEventListener(
    "input", renderMembers
);

$("memberStatus").addEventListener(
    "change", renderMembers
);

$("addMemberBtn").addEventListener("click", () => {
    memberForm();
});

function memberForm(id = null) {

    requireAdmin();

    const member = members.find(m => m.id === id);

    openModal(
        member ? "Edit Member" : "Add Member",
        `
        <form id="memberForm">

            <label>Member Name</label>
            <input name="name" required
                value="${escapeHTML(member?.name || "")}">

            <label>Status</label>
            <select name="status">
                ${["Active", "Exit", "Closed"].map(s => `
                    <option value="${s}"
                        ${member?.status === s
                            ? "selected" : ""}>
                        ${s}
                    </option>
                `).join("")}
            </select>

            <label>Monthly Contribution</label>
            <input type="number" name="rate"
                min="0" step="0.01" required
                value="${Number(
                    member?.monthlyRate ??
                    settings.monthlyRate
                )}">

            <label>Joining Date (if known)</label>
            <input type="date" name="joinDate"
                value="${escapeHTML(
                    member?.joinDate || ""
                )}">

            <label>Remarks</label>
            <input name="remarks"
                value="${escapeHTML(
                    member?.remarks || ""
                )}">

            <button type="submit">Save Member</button>

        </form>
        `
    );

    bindForm("memberForm", async form => {

        const data = {

            name: form.get("name").trim().toUpperCase(),
            status: form.get("status"),
            monthlyRate: Number(form.get("rate")),
            joinDate: form.get("joinDate"),
            remarks: form.get("remarks").trim(),
            order: member?.order ??
                Math.max(0, ...members.map(
                    m => Number(m.order || 0)
                )) + 1

        };

        if (!data.name) {
            throw new Error("Enter member name.");
        }

        if (member) {

            await updateDoc(
                doc(db, "members", id),
                data
            );

        } else {

            await addDoc(
                collection(db, "members"),
                data
            );

        }

        await saved("Member saved successfully.");

    });
}

// ==========================================
// MONTHLY ACCOUNTS
// ==========================================

function renderAccounts() {

    const year = Number($("accountsYear").value);

    const search =
        $("accountsSearch").value.toLowerCase();

    const filtered = members.filter(m =>
        m.name.toLowerCase().includes(search)
    );

    const yearEntries = contributions.filter(c =>
        Number(c.year) === year
    );

    let html = "";

    filtered.forEach(member => {

        const entries = yearEntries.filter(c =>
            c.memberId === member.id
        );

        const cells = months.map((month, index) => {

            const amount = sum(entries.filter(c =>
                Number(c.month) === index + 1
            ));

            return `<td>${amount
                ? money(amount)
                : "—"}</td>`;

        }).join("");

        html += `
            <tr>
                <td>
                    ${escapeHTML(member.name)}
                    ${isAdmin ? `
                        <button data-action="memberEntries"
                            data-id="${escapeHTML(member.id)}">
                            Entries
                        </button>
                    ` : ""}
                </td>
                ${cells}
                <td><strong>
                    ${money(sum(entries))}
                </strong></td>
            </tr>
        `;

    });

    const visibleIds = new Set(
        filtered.map(m => m.id)
    );

    const visibleEntries = yearEntries.filter(c =>
        visibleIds.has(c.memberId)
    );

    html += `
        <tr>
            <th>Total</th>
            ${months.map((month, index) => `
                <th>${money(sum(
                    visibleEntries.filter(c =>
                        Number(c.month) === index + 1
                    )
                ))}</th>
            `).join("")}
            <th>${money(sum(visibleEntries))}</th>
        </tr>
    `;

    $("accountsBody").innerHTML = html;
}

$("accountsYear").addEventListener(
    "change", renderAccounts
);

$("accountsSearch").addEventListener(
    "input", renderAccounts
);

function memberOptions(selected = "") {

    return members.map(member => `
        <option value="${escapeHTML(member.id)}"
            ${member.id === selected ? "selected" : ""}>
            ${escapeHTML(member.name)}
        </option>
    `).join("");
}

$("addContributionBtn").addEventListener(
    "click", () => contributionForm()
);

function contributionForm() {

    requireAdmin();

    if (!members.length) {
        toast("Add members first.");
        return;
    }

    openModal("Contribution Payment", `
        <form id="contributionForm">

            <label>Member</label>
            <select name="memberId" id="paymentMember"
                required>
                ${memberOptions()}
            </select>

            <label>Contribution Year</label>
            <input type="number" name="year"
                min="2017" max="2100" required
                value="${Number(
                    $("accountsYear").value ||
                    currentYear
                )}">

            <label>From Month</label>
            <select name="fromMonth">
                ${months.map((m, i) => `
                    <option value="${i + 1}">
                        ${m}
                    </option>
                `).join("")}
            </select>

            <label>To Month</label>
            <select name="toMonth">
                ${months.map((m, i) => `
                    <option value="${i + 1}">
                        ${m}
                    </option>
                `).join("")}
            </select>

            <label>Amount Per Month</label>
            <input type="number" name="amount"
                id="paymentRate"
                min="0.01" step="0.01" required
                value="${Number(
                    members[0]?.monthlyRate ??
                    settings.monthlyRate
                )}">

            <label>Payment Date</label>
            <input type="date" name="date"
                required value="${today()}">

            <label>Reduce Existing Pending By</label>
            <input type="number" name="reducePending"
                min="0" step="0.01" value="0" required>

            <p style="margin-bottom:15px;color:#64748b">
                Enter the amount of this payment that
                settles existing outstanding dues for
                the selected year. Leave zero for
                advance or additional contributions.
            </p>

            <label>Remarks</label>
            <input name="remarks">

            <button type="submit">Save Payment</button>

        </form>
    `);

    $("paymentMember").addEventListener(
        "change", e => {

            const member = members.find(m =>
                m.id === e.target.value
            );

            $("paymentRate").value =
                member?.monthlyRate ??
                settings.monthlyRate;

        }
    );

    bindForm("contributionForm", async form => {

        const memberId = form.get("memberId");
        const year = Number(form.get("year"));
        const from = Number(form.get("fromMonth"));
        const to = Number(form.get("toMonth"));
        const amount = Number(form.get("amount"));
        const reduction = Number(
            form.get("reducePending")
        );

        if (to < from) {
            throw new Error("Invalid month range.");
        }

        if (year === 2017 && from < 7) {
            throw new Error(
                "Accounts started in July 2017."
            );
        }

        const total = amount * (to - from + 1);

        if (reduction < 0 || reduction > total) {
            throw new Error(
                "Invalid pending reduction."
            );
        }

        const duplicate = contributions.some(c =>
            c.memberId === memberId &&
            Number(c.year) === year &&
            Number(c.month) >= from &&
            Number(c.month) <= to
        );

        if (duplicate && !confirm(
            "Some selected months already contain " +
            "payments. Add additional payment?"
        )) {
            return;
        }

        const pendingId = `${memberId}_${year}`;

        const pendingRef = doc(
            db, "pending", pendingId
        );

        const entryRefs = [];

        for (let month = from; month <= to; month++) {

            entryRefs.push({
                month,
                ref: doc(collection(db, "contributions"))
            });

        }

        await runTransaction(db, async transaction => {

            let due = 0;

            if (reduction > 0) {

                const snapshot = await transaction.get(
                    pendingRef
                );

                due = snapshot.exists()
                    ? Number(snapshot.data().amount)
                    : 0;

                if (reduction > due) {
                    throw new Error(
                        "Reduction exceeds existing pending."
                    );
                }

            }

            entryRefs.forEach(({month, ref}, index) => {

                const allocatedReduction = Math.min(
                    amount,
                    Math.max(
                        0,
                        reduction - index * amount
                    )
                );

                transaction.set(ref, {

                    memberId,
                    year,
                    month,
                    amount,
                    date: form.get("date"),
                    remarks: form.get("remarks"),
                    pendingReduction: allocatedReduction

                });

            });

            if (reduction > 0) {

                transaction.set(pendingRef, {
                    memberId,
                    year,
                    amount: Math.round(
                        (due - reduction) * 100
                    ) / 100
                }, { merge: true });

            }

        });

        await saved("Payment saved successfully.");

    });
}

function showMemberEntries(memberId) {

    requireAdmin();

    const year = Number($("accountsYear").value);

    const entries = contributions.filter(c =>
        c.memberId === memberId &&
        Number(c.year) === year
    ).sort((a, b) => a.month - b.month);

    openModal(
        `${memberName(memberId)} - ${year}`,
        `
        <div class="table-wrap">
            <table>
                <thead>
                    <tr>
                        <th>Month</th>
                        <th>Amount</th>
                        <th>Action</th>
                    </tr>
                </thead>
                <tbody>
                    ${entries.map(entry => `
                        <tr>
                            <td>${months[entry.month - 1]}</td>
                            <td>${money(entry.amount)}</td>
                            <td>
                                <button
                                    data-action="deleteContribution"
                                    data-id="${escapeHTML(entry.id)}">
                                    Delete
                                </button>
                            </td>
                        </tr>
                    `).join("")}
                </tbody>
            </table>
        </div>
        <p style="margin-top:15px">
            To correct an entry, delete it and enter
            the correct payment again.
        </p>
        `
    );
}

async function deleteContribution(id) {

    requireAdmin();

    if (!confirm("Delete this payment entry?")) {
        return;
    }

    await runTransaction(db, async transaction => {

        const entryRef = doc(db, "contributions", id);

        const snapshot = await transaction.get(entryRef);

        if (!snapshot.exists()) {
            return;
        }

        const entry = snapshot.data();

        const reduction = Number(
            entry.pendingReduction || 0
        );

        if (reduction > 0) {

            const pendingRef = doc(
                db,
                "pending",
                `${entry.memberId}_${entry.year}`
            );

            const dueDoc = await transaction.get(
                pendingRef
            );

            const due = dueDoc.exists()
                ? Number(dueDoc.data().amount)
                : 0;

            transaction.set(pendingRef, {
                memberId: entry.memberId,
                year: entry.year,
                amount: Math.round(
                    (due + reduction) * 100
                ) / 100
            }, { merge: true });

        }

        transaction.delete(entryRef);

    });

    await saved("Payment deleted.");

}

// ==========================================
// PENDING LIST
// ==========================================

function getFilteredPending() {

    const year = $("pendingYear").value;

    const search =
        $("pendingSearch").value.toLowerCase();

    return pending.filter(p =>

        Number(p.amount) > 0 &&
        (!year || Number(p.year) === Number(year)) &&
        memberName(p.memberId)
            .toLowerCase().includes(search)

    );
}

function renderPending() {

    const entries = getFilteredPending();

    const grouped = new Map();

    entries.forEach(entry => {

        const key = entry.memberId;

        if (!grouped.has(key)) {
            grouped.set(key, {
                memberId: key,
                amount: 0,
                years: []
            });
        }

        const item = grouped.get(key);

        item.amount += Number(entry.amount);
        item.years.push(entry.year);

    });

    const rows = [...grouped.values()].sort(
        (a, b) => b.amount - a.amount
    );

    $("pendingBody").innerHTML = rows.map(
        (item, index) => `
        <tr>
            <td>${index + 1}</td>
            <td>${escapeHTML(
                memberName(item.memberId)
            )}</td>
            <td>${item.years.sort(
                (a,b) => a-b
            ).join(", ")}</td>
            <td>${money(item.amount)}</td>
            <td>
                <button data-action="pendingDetails"
                    data-id="${escapeHTML(item.memberId)}">
                    Details
                </button>
            </td>
        </tr>
        `
    ).join("") + `
        <tr>
            <th colspan="3">Total Pending</th>
            <th>${money(sum(rows))}</th>
            <th></th>
        </tr>
    `;

    if (isAdmin && !$("addPendingBtn")) {

        const button = document.createElement("button");

        button.id = "addPendingBtn";
        button.className = "admin-only";
        button.textContent = "+ Set Pending";

        button.addEventListener("click", () => {
            pendingForm();
        });

        $("exportPendingBtn").after(button);

    }

}

$("pendingSearch").addEventListener(
    "input", renderPending
);

$("pendingYear").addEventListener(
    "change", renderPending
);

function pendingDetails(memberId) {

    const entries = pending.filter(p =>
        p.memberId === memberId &&
        Number(p.amount) > 0
    ).sort((a,b) => a.year - b.year);

    openModal(memberName(memberId), `
        <div class="table-wrap">
            <table>
                <thead>
                    <tr>
                        <th>Year</th>
                        <th>Pending</th>
                        ${isAdmin ? "<th>Action</th>" : ""}
                    </tr>
                </thead>
                <tbody>
                    ${entries.map(p => `
                        <tr>
                            <td>${p.year}</td>
                            <td>${money(p.amount)}</td>
                            ${isAdmin ? `
                                <td>
                                    <button
                                        data-action="editPending"
                                        data-id="${escapeHTML(p.id)}">
                                        Edit
                                    </button>
                                </td>
                            ` : ""}
                        </tr>
                    `).join("")}
                    <tr>
                        <th>Total</th>
                        <th>${money(sum(entries))}</th>
                        ${isAdmin ? "<th></th>" : ""}
                    </tr>
                </tbody>
            </table>
        </div>
    `);
}

function pendingForm(id = null) {

    requireAdmin();

    if (!members.length) {
        toast("Add members first.");
        return;
    }

    const entry = pending.find(p => p.id === id);

    openModal("Set Outstanding Balance", `
        <form id="pendingForm">

            <label>Member</label>
            <select name="memberId"
                ${entry ? "disabled" : ""}>
                ${memberOptions(entry?.memberId)}
            </select>

            <label>Year</label>
            <input type="number" name="year"
                min="2017" max="2100" required
                ${entry ? "readonly" : ""}
                value="${Number(
                    entry?.year || currentYear
                )}">

            <label>Total Pending for Selected Year</label>
            <input type="number" name="amount"
                min="0" step="0.01" required
                value="${Number(entry?.amount || 0)}">

            <p style="margin-bottom:15px;color:#64748b">
                This replaces the outstanding balance
                for the selected member and year.
                Enter zero to clear the balance.
            </p>

            <button type="submit">Save Pending</button>

        </form>
    `);

    bindForm("pendingForm", async form => {

        const memberId =
            entry?.memberId || form.get("memberId");

        const year = Number(form.get("year"));

        const amount = Number(form.get("amount"));

        const key = `${memberId}_${year}`;

        await setDoc(doc(db, "pending", key), {

            memberId,
            year,
            amount

        }, { merge: true });

        await saved("Pending balance updated.");

    });
}

// ==========================================
// MAHALLU PAYMENTS
// ==========================================

function renderPayments() {

    const entries = [...mahalluPayments].sort(
        (a,b) => a.date.localeCompare(b.date)
    );

    $("paymentsBody").innerHTML = entries.map(
        (entry, index) => `
        <tr>
            <td>${index + 1}</td>
            <td>${escapeHTML(
                entry.date.split("-").reverse().join("-")
            )}</td>
            <td>${money(entry.amount)}</td>
            <td>${escapeHTML(entry.remarks || "")}</td>
            <td>
                ${isAdmin ? `
                    <button data-action="editMahallu"
                        data-id="${escapeHTML(entry.id)}">
                        Edit
                    </button>
                    <button data-action="deleteMahallu"
                        data-id="${escapeHTML(entry.id)}">
                        Delete
                    </button>
                ` : "—"}
            </td>
        </tr>
        `
    ).join("") + `
        <tr>
            <th colspan="2">Total Paid</th>
            <th>${money(sum(entries))}</th>
            <th colspan="2"></th>
        </tr>
    `;
}

$("addMahalluPaymentBtn").addEventListener(
    "click", () => mahalluForm()
);

function mahalluForm(id = null) {

    requireAdmin();

    const entry = mahalluPayments.find(p =>
        p.id === id
    );

    openModal(
        entry ? "Edit Mahallu Payment" : "Add Mahallu Payment",
        `
        <form id="mahalluForm">

            <label>Payment Date</label>
            <input type="date" name="date"
                required value="${escapeHTML(
                    entry?.date || today()
                )}">

            <label>Amount Paid</label>
            <input type="number" name="amount"
                min="0.01" step="0.01" required
                value="${Number(entry?.amount || 0)}">

            <label>Remarks / Reference</label>
            <input name="remarks"
                value="${escapeHTML(
                    entry?.remarks || ""
                )}">

            <button type="submit">Save Payment</button>

        </form>
        `
    );

    bindForm("mahalluForm", async form => {

        const data = {

            date: form.get("date"),
            amount: Number(form.get("amount")),
            remarks: form.get("remarks")

        };

        if (entry) {

            await updateDoc(
                doc(db, "mahalluPayments", id),
                data
            );

        } else {

            await addDoc(
                collection(db, "mahalluPayments"),
                data
            );

        }

        await saved("Mahallu payment saved.");

    });
}

async function deleteMahallu(id) {

    requireAdmin();

    if (!confirm("Delete this Mahallu payment?")) {
        return;
    }

    await deleteDoc(doc(db, "mahalluPayments", id));

    await saved("Mahallu payment deleted.");

}

// ==========================================
// REPORTS
// ==========================================

function reportData() {

    const year = $("reportYear").value;

    if (!year) {

        const totals = getTotals();

        return {
            title: "Consolidated Financial Report",
            period: "July 2017 onwards",
            opening: 0,
            collection: totals.totalCollection,
            paid: totals.totalPaid,
            pending: totals.totalPending,
            closing: totals.cashBalance
        };

    }

    const selected = getYearSummary(year);

    const opening = sum(
        contributions.filter(c =>
            Number(c.year) < Number(year)
        )
    ) - sum(
        mahalluPayments.filter(p =>
            Number(p.date.slice(0,4)) < Number(year)
        )
    );

    return {
        title: "Annual Financial Report",
        period: year,
        opening,
        collection: selected.collection,
        paid: selected.paid,
        pending: selected.pending,
        closing:
            opening + selected.collection - selected.paid
    };
}

function renderReport() {

    const data = reportData();

    $("reportContent").innerHTML = `
        <div style="text-align:center;margin:25px 0">
            <h2>GCC KUTTYALAM KOOTAYMA</h2>
            <h3 style="margin-top:10px">
                ${data.title}
            </h3>
            <p>${data.period}</p>
        </div>

        <div class="table-wrap">
            <table>
                <tbody>
                    <tr>
                        <td>Opening Cash Balance</td>
                        <td>${money(data.opening)}</td>
                    </tr>
                    <tr>
                        <td>Total Collection</td>
                        <td>${money(data.collection)}</td>
                    </tr>
                    <tr>
                        <td>Paid to Mahallu</td>
                        <td>${money(data.paid)}</td>
                    </tr>
                    <tr>
                        <th>Closing Cash Balance</th>
                        <th>${money(data.closing)}</th>
                    </tr>
                    <tr>
                        <td>Current Outstanding
                            for Selected Period</td>
                        <td>${money(data.pending)}</td>
                    </tr>
                </tbody>
            </table>
        </div>

        <p style="margin-top:20px;color:#64748b">
            Collections are grouped by contribution
            year. Outstanding balances are current
            recorded dues, not historical year-end
            snapshots. Cash figures are calculated
            from recorded collections and transfers.
        </p>

        <p style="margin-top:15px">
            Cash Custodian:
            ${escapeHTML(settings.cashHolder)}
        </p>
    `;
}

$("generateReportBtn").addEventListener(
    "click", renderReport
);

$("reportYear").addEventListener(
    "change", renderReport
);

$("printReportBtn").addEventListener("click", () => {
    renderReport();
    window.print();
});

// ==========================================
// CSV EXPORT
// ==========================================

function exportCSV(filename, rows) {

    const csv = rows.map(row =>

        row.map(value => {

            let text = String(value ?? "");

            if (/^[=+\-@\t\r]/.test(text) &&
                typeof value !== "number") {
                text = "'" + text;
            }

            return '"' + text.replace(/"/g, '""') + '"';

        }).join(",")

    ).join("\r\n");

    const blob = new Blob(
        ["\uFEFF", csv],
        { type: "text/csv;charset=utf-8;" }
    );

    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$("exportPendingBtn").addEventListener("click", () => {

    const rows = [
        ["Member Name", "Year", "Pending Amount"]
    ];

    const entries = getFilteredPending();

    entries.forEach(entry => {

        rows.push([
            memberName(entry.memberId),
            entry.year,
            Number(entry.amount)
        ]);

    });

    rows.push(["Total", "", sum(entries)]);

    exportCSV("GCC-Pending-Report.csv", rows);

});

$("exportReportBtn").addEventListener("click", () => {

    const data = reportData();

    exportCSV("GCC-Financial-Report.csv", [

        ["GCC KUTTYALAM KOOTAYMA"],
        ["Period", data.period],
        ["Opening Balance", data.opening],
        ["Collection", data.collection],
        ["Paid to Mahallu", data.paid],
        ["Closing Balance", data.closing],
        ["Current Outstanding", data.pending]

    ]);

});

// ==========================================
// ADMIN - MEMBER ACCESS
// ==========================================

$("manageAccessBtn").addEventListener("click", () => {
    perform(manageAccess);
});

async function manageAccess() {

    requireAdmin();

    const access = await readCollection("memberAccess");

    $("adminContent").innerHTML = `
        <div style="margin-top:25px">

            <h3>Approved Member Accounts</h3>

            <p style="margin-bottom:15px">
                First create the member's login in
                Firebase Authentication. Then paste
                their Authentication UID below.
            </p>

            <form id="accessForm">

                <div class="filters">
                    <input name="uid"
                        placeholder="Firebase User UID"
                        required>

                    <input name="name"
                        placeholder="Account Name"
                        required>

                    <button type="submit">
                        Approve Access
                    </button>
                </div>

            </form>

            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Name</th>
                            <th>UID</th>
                            <th>Action</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${access.map(item => `
                            <tr>
                                <td>${escapeHTML(item.name)}</td>
                                <td>${escapeHTML(item.id)}</td>
                                <td>
                                    <button
                                        data-action="removeAccess"
                                        data-id="${escapeHTML(item.id)}">
                                        Revoke
                                    </button>
                                </td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>

        </div>
    `;

    bindForm("accessForm", async form => {

        const uid = form.get("uid").trim();

        if (!uid || uid.includes("/")) {
            throw new Error("Invalid UID.");
        }

        await setDoc(
            doc(db, "memberAccess", uid),
            {
                name: form.get("name").trim()
            }
        );

        toast("Member access approved.");

        await manageAccess();

    });
}

async function removeAccess(uid) {

    requireAdmin();

    if (!confirm("Revoke member access?")) {
        return;
    }

    await deleteDoc(
        doc(db, "memberAccess", uid)
    );

    toast("Access revoked.");

    await manageAccess();

}

// ==========================================
// ADMIN - SETTINGS
// ==========================================

$("settingsBtn").addEventListener("click", () => {

    requireAdmin();

    openModal("Contribution Settings", `
        <form id="settingsForm">

            <label>Default Monthly Contribution</label>
            <input type="number" name="rate"
                min="0" step="0.01" required
                value="${Number(settings.monthlyRate)}">

            <label>Cash Custodian</label>
            <input name="cashHolder" required
                value="${escapeHTML(settings.cashHolder)}">

            <p style="margin-bottom:15px;color:#64748b">
                Changing the default rate will not
                modify historical contributions or
                existing member-specific rates.
            </p>

            <button type="submit">Save Settings</button>

        </form>
    `);

    bindForm("settingsForm", async form => {

        await setDoc(
            doc(db, "settings", "general"),
            {
                monthlyRate: Number(form.get("rate")),
                cashHolder: form.get("cashHolder").trim(),
                startYear: 2017
            },
            { merge: true }
        );

        await saved("Settings updated.");

    });
});

// ==========================================
// HISTORICAL IMPORT
// ==========================================

$("importDataBtn").addEventListener("click", () => {

    requireAdmin();

    window.location.href = "import.html";

});

// ==========================================
// MODAL & FORM HELPERS
// ==========================================

function openModal(title, content) {

    $("modalTitle").textContent = title;
    $("modalContent").innerHTML = content;
    $("modal").classList.remove("hidden");

}

function closeModal() {

    $("modal").classList.add("hidden");
    $("modalContent").innerHTML = "";

}

$("closeModal").addEventListener("click", closeModal);

$("modal").addEventListener("click", e => {

    if (e.target === $("modal")) {
        closeModal();
    }

});

function bindForm(id, action) {

    $(id).addEventListener("submit", async e => {

        e.preventDefault();

        const form = e.currentTarget;
        const data = new FormData(form);

        const button = form.querySelector(
            'button[type="submit"]'
        );

        if (button) {
            button.disabled = true;
        }

        try {

            requireAdmin();

            await action(data);

        } catch (error) {

            console.error(error);
            toast(error.message || "Unable to save.");

        } finally {

            if (button) {
                button.disabled = false;
            }

        }

    });
}

async function saved(message) {

    closeModal();

    try {

        await loadAllData();
        toast(message);

    } catch (error) {

        console.error(error);

        toast(
            "Saved, but refresh failed. Reload the page."
        );

    }
}

function today() {

    const date = new Date();

    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");

}

// ==========================================
// TABLE ACTION BUTTONS
// ==========================================

document.addEventListener("click", e => {

    const button = e.target.closest("[data-action]");

    if (!button) {
        return;
    }

    const id = button.dataset.id;

    const action = button.dataset.action;

    const actions = {

        editMember: () => memberForm(id),
        memberEntries: () => showMemberEntries(id),
        deleteContribution: () => deleteContribution(id),
        pendingDetails: () => pendingDetails(id),
        editPending: () => pendingForm(id),
        editMahallu: () => mahalluForm(id),
        deleteMahallu: () => deleteMahallu(id),
        removeAccess: () => removeAccess(id)

    };

    if (actions[action]) {
        perform(actions[action]);
    }

});
