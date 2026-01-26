// Global variables
// Auto-detect API URL - works locally and in production
const API_URL = window.location.hostname === 'localhost' 
  ? 'http://localhost:3000/api'
  : window.location.origin + '/api';
let token = localStorage.getItem('token');
let currentUser = null;
let scanner = null;
let currentItem = null;

// Initialize app
document.addEventListener('DOMContentLoaded', () => {
    if (token) {
        loadUser();
    } else {
        document.getElementById('loginPage').classList.remove('hidden');
        document.getElementById('mainApp').classList.add('hidden');
    }
});

// ===== AUTHENTICATION =====
document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const username = document.getElementById('loginUsername').value;
    const password = document.getElementById('loginPassword').value;
    
    try {
        const response = await fetch(`${API_URL}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            token = data.token;
            currentUser = data.user;
            localStorage.setItem('token', token);
            showAlert('loginAlert', 'Login successful!', 'success');
            setTimeout(() => {
                document.getElementById('loginPage').classList.add('hidden');
                document.getElementById('mainApp').classList.remove('hidden');
                loadDashboard();
                setupUserInterface();
            }, 500);
        } else {
            showAlert('loginAlert', data.error || 'Login failed', 'error');
        }
    } catch (err) {
        showAlert('loginAlert', 'Connection error: ' + err.message, 'error');
    }
});

function loadUser() {
    // Token exists, load main app
    document.getElementById('loginPage').classList.add('hidden');
    document.getElementById('mainApp').classList.remove('hidden');
    loadDashboard();
}

function setupUserInterface() {
    document.getElementById('currentUser').textContent = currentUser.username;
    const roleEl = document.getElementById('userRole');
    roleEl.textContent = currentUser.role;
    roleEl.className = `role-badge role-${currentUser.role}`;
    
    // Show/hide features based on role
    if (currentUser.role === 'admin' || currentUser.role === 'manager') {
        document.getElementById('navActivity').classList.remove('hidden');
        document.getElementById('addItemBtn').classList.remove('hidden');
        document.getElementById('actionHeader').classList.remove('hidden');
    }
    
    if (currentUser.role === 'admin') {
        document.getElementById('navUsers').classList.remove('hidden');
    }
}

function logout() {
    localStorage.removeItem('token');
    token = null;
    currentUser = null;
    location.reload();
}

// ===== API CALLS =====
async function apiCall(endpoint, options = {}) {
    const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        ...options.headers
    };
    
    try {
        const response = await fetch(`${API_URL}${endpoint}`, {
            ...options,
            headers
        });
        
        const data = await response.json();
        
        if (!response.ok) {
            throw new Error(data.error || 'Request failed');
        }
        
        return data;
    } catch (err) {
        throw err;
    }
}

// ===== NAVIGATION =====
function showPage(page) {
    // Hide all pages
    document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
    
    // Deactivate all nav buttons
    document.querySelectorAll('.nav button').forEach(b => b.classList.remove('active'));
    
    // Show selected page
    document.getElementById(`${page}Page`).classList.remove('hidden');
    document.getElementById(`nav${page.charAt(0).toUpperCase() + page.slice(1)}`).classList.add('active');
    
    // Load page data
    if (page === 'dashboard') loadDashboard();
    if (page === 'inventory') loadInventory();
    if (page === 'activity') loadActivity();
    if (page === 'users') loadUsers();
    if (page === 'scanner') {
        currentItem = null;
        document.getElementById('scanResult').classList.add('hidden');
    }
}

// ===== DASHBOARD =====
async function loadDashboard() {
    try {
        const stats = await apiCall('/stats');
        document.getElementById('statTotalItems').textContent = stats.totalItems;
        document.getElementById('statTotalQuantity').textContent = stats.totalQuantity;
        document.getElementById('statLowStock').textContent = stats.lowStockItems;
        
        const lowStock = await apiCall('/low-stock');
        const tbody = document.getElementById('lowStockTable');
        tbody.innerHTML = '';
        
        if (lowStock.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--text-dim);">No low stock items</td></tr>';
        } else {
            lowStock.forEach(item => {
                const row = `
                    <tr>
                        <td>${item.barcode}</td>
                        <td>${item.name}</td>
                        <td class="low-stock">${item.quantity}</td>
                        <td>${item.min_quantity}</td>
                        <td>${item.location || '-'}</td>
                    </tr>
                `;
                tbody.innerHTML += row;
            });
        }
        
        setupUserInterface();
    } catch (err) {
        showAlert('mainAlert', 'Error loading dashboard: ' + err.message, 'error');
    }
}

// ===== SCANNER =====
function startScanner() {
    const reader = document.getElementById('reader');
    
    if (!scanner) {
        scanner = new Html5Qrcode("reader");
    }
    
    scanner.start(
        { facingMode: "environment" },
        {
            fps: 10,
            qrbox: { width: 250, height: 250 }
        },
        onScanSuccess,
        onScanError
    ).then(() => {
        document.getElementById('startScanBtn').classList.add('hidden');
        document.getElementById('stopScanBtn').classList.remove('hidden');
    }).catch(err => {
        showAlert('mainAlert', 'Camera error: ' + err, 'error');
    });
}

function stopScanner() {
    if (scanner) {
        scanner.stop().then(() => {
            document.getElementById('startScanBtn').classList.remove('hidden');
            document.getElementById('stopScanBtn').classList.add('hidden');
        });
    }
}

function onScanSuccess(decodedText) {
    document.getElementById('manualBarcode').value = decodedText;
    manualScan();
    stopScanner();
}

function onScanError(errorMessage) {
    // Silent - scanning errors are normal
}

async function manualScan() {
    const barcode = document.getElementById('manualBarcode').value.trim();
    
    if (!barcode) {
        showAlert('mainAlert', 'Please enter a barcode', 'error');
        return;
    }
    
    try {
        const item = await apiCall(`/items/${barcode}`);
        currentItem = item;
        displayScannedItem(item);
    } catch (err) {
        showAlert('mainAlert', 'Item not found: ' + barcode, 'error');
        currentItem = null;
        document.getElementById('scanResult').classList.add('hidden');
    }
}

function displayScannedItem(item) {
    const infoDiv = document.getElementById('scanItemInfo');
    infoDiv.innerHTML = `
        <p><strong>Barcode:</strong> ${item.barcode}</p>
        <p><strong>Name:</strong> ${item.name}</p>
        <p><strong>Description:</strong> ${item.description || '-'}</p>
        <p><strong>Current Quantity:</strong> ${item.quantity}</p>
        <p><strong>Location:</strong> ${item.location || '-'}</p>
    `;
    document.getElementById('scanResult').classList.remove('hidden');
    document.getElementById('scanQuantity').value = 1;
}

async function scanIn() {
    if (!currentItem) return;
    
    const quantity = parseInt(document.getElementById('scanQuantity').value);
    
    try {
        const result = await apiCall('/scan/in', {
            method: 'POST',
            body: JSON.stringify({
                barcode: currentItem.barcode,
                quantity
            })
        });
        
        showAlert('mainAlert', `✓ Scanned in ${quantity} unit(s) of ${result.item.name}`, 'success');
        currentItem = result.item;
        displayScannedItem(result.item);
        document.getElementById('manualBarcode').value = '';
    } catch (err) {
        showAlert('mainAlert', 'Scan in failed: ' + err.message, 'error');
    }
}

async function scanOut() {
    if (!currentItem) return;
    
    const quantity = parseInt(document.getElementById('scanQuantity').value);
    
    try {
        const result = await apiCall('/scan/out', {
            method: 'POST',
            body: JSON.stringify({
                barcode: currentItem.barcode,
                quantity
            })
        });
        
        let message = `✓ Scanned out ${quantity} unit(s) of ${result.item.name}`;
        if (result.lowStock) {
            message += ' ⚠️ LOW STOCK WARNING!';
            showAlert('mainAlert', message, 'warning');
        } else {
            showAlert('mainAlert', message, 'success');
        }
        
        currentItem = result.item;
        displayScannedItem(result.item);
        document.getElementById('manualBarcode').value = '';
    } catch (err) {
        showAlert('mainAlert', 'Scan out failed: ' + err.message, 'error');
    }
}

// ===== INVENTORY =====
async function loadInventory() {
    try {
        const items = await apiCall('/items');
        const tbody = document.getElementById('inventoryTable');
        tbody.innerHTML = '';
        
        if (items.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; color: var(--text-dim);">No items in inventory</td></tr>';
        } else {
            items.forEach(item => {
                const quantityClass = item.quantity <= item.min_quantity ? 'low-stock' : '';
                const actions = (currentUser.role === 'admin' || currentUser.role === 'manager') ? `
                    <button class="action-btn" onclick="editItem(${item.id})">Edit</button>
                    ${currentUser.role === 'admin' ? `<button class="action-btn" onclick="deleteItem(${item.id}, '${item.name}')">Delete</button>` : ''}
                ` : '';
                
                const row = `
                    <tr>
                        <td>${item.barcode}</td>
                        <td>${item.name}</td>
                        <td>${item.description || '-'}</td>
                        <td class="${quantityClass}">${item.quantity}</td>
                        <td>${item.location || '-'}</td>
                        <td>${item.min_quantity}</td>
                        ${actions ? `<td>${actions}</td>` : ''}
                    </tr>
                `;
                tbody.innerHTML += row;
            });
        }
    } catch (err) {
        showAlert('mainAlert', 'Error loading inventory: ' + err.message, 'error');
    }
}

function openAddItemModal() {
    document.getElementById('itemModalTitle').textContent = 'Add Item';
    document.getElementById('itemForm').reset();
    document.getElementById('itemBarcode').disabled = false;
    document.getElementById('itemModal').classList.add('active');
    currentEditingItemId = null;
}

let currentEditingItemId = null;

async function editItem(id) {
    try {
        const items = await apiCall('/items');
        const item = items.find(i => i.id === id);
        
        if (!item) return;
        
        document.getElementById('itemModalTitle').textContent = 'Edit Item';
        document.getElementById('itemBarcode').value = item.barcode;
        document.getElementById('itemBarcode').disabled = true;
        document.getElementById('itemName').value = item.name;
        document.getElementById('itemDescription').value = item.description || '';
        document.getElementById('itemQuantity').value = item.quantity;
        document.getElementById('itemLocation').value = item.location || '';
        document.getElementById('itemMinQuantity').value = item.min_quantity;
        
        currentEditingItemId = id;
        document.getElementById('itemModal').classList.add('active');
    } catch (err) {
        showAlert('mainAlert', 'Error loading item: ' + err.message, 'error');
    }
}

function closeItemModal() {
    document.getElementById('itemModal').classList.remove('active');
    currentEditingItemId = null;
}

document.getElementById('itemForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const itemData = {
        barcode: document.getElementById('itemBarcode').value,
        name: document.getElementById('itemName').value,
        description: document.getElementById('itemDescription').value,
        quantity: parseInt(document.getElementById('itemQuantity').value),
        location: document.getElementById('itemLocation').value,
        min_quantity: parseInt(document.getElementById('itemMinQuantity').value)
    };
    
    try {
        if (currentEditingItemId) {
            await apiCall(`/items/${currentEditingItemId}`, {
                method: 'PUT',
                body: JSON.stringify(itemData)
            });
            showAlert('mainAlert', 'Item updated successfully', 'success');
        } else {
            await apiCall('/items', {
                method: 'POST',
                body: JSON.stringify(itemData)
            });
            showAlert('mainAlert', 'Item added successfully', 'success');
        }
        
        closeItemModal();
        loadInventory();
    } catch (err) {
        showAlert('mainAlert', 'Error saving item: ' + err.message, 'error');
    }
});

async function deleteItem(id, name) {
    if (!confirm(`Are you sure you want to delete "${name}"?`)) return;
    
    try {
        await apiCall(`/items/${id}`, { method: 'DELETE' });
        showAlert('mainAlert', 'Item deleted successfully', 'success');
        loadInventory();
    } catch (err) {
        showAlert('mainAlert', 'Error deleting item: ' + err.message, 'error');
    }
}

// ===== ACTIVITY LOG =====
async function loadActivity() {
    try {
        const logs = await apiCall('/activity');
        const tbody = document.getElementById('activityTable');
        tbody.innerHTML = '';
        
        if (logs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-dim);">No activity logged</td></tr>';
        } else {
            logs.forEach(log => {
                const timestamp = new Date(log.timestamp).toLocaleString();
                const qtyChange = log.quantity_change ? (log.quantity_change > 0 ? `+${log.quantity_change}` : log.quantity_change) : '-';
                
                const row = `
                    <tr>
                        <td>${timestamp}</td>
                        <td>${log.username}</td>
                        <td>${log.item_name} (${log.barcode})</td>
                        <td>${log.action.replace('_', ' ').toUpperCase()}</td>
                        <td>${qtyChange}</td>
                        <td>${log.notes || '-'}</td>
                    </tr>
                `;
                tbody.innerHTML += row;
            });
        }
    } catch (err) {
        showAlert('mainAlert', 'Error loading activity: ' + err.message, 'error');
    }
}

// ===== USER MANAGEMENT =====
async function loadUsers() {
    try {
        const users = await apiCall('/users');
        const tbody = document.getElementById('usersTable');
        tbody.innerHTML = '';
        
        users.forEach(user => {
            const created = new Date(user.created_at).toLocaleDateString();
            const deleteBtn = user.username !== 'admin' ? `<button class="action-btn" onclick="deleteUser(${user.id}, '${user.username}')">Delete</button>` : '';
            
            const row = `
                <tr>
                    <td>${user.username}</td>
                    <td><span class="role-badge role-${user.role}">${user.role}</span></td>
                    <td>${created}</td>
                    <td>${deleteBtn}</td>
                </tr>
            `;
            tbody.innerHTML += row;
        });
    } catch (err) {
        showAlert('mainAlert', 'Error loading users: ' + err.message, 'error');
    }
}

function openAddUserModal() {
    document.getElementById('userForm').reset();
    document.getElementById('userModal').classList.add('active');
}

function closeUserModal() {
    document.getElementById('userModal').classList.remove('active');
}

document.getElementById('userForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const userData = {
        username: document.getElementById('newUsername').value,
        password: document.getElementById('newPassword').value,
        role: document.getElementById('newRole').value
    };
    
    try {
        await apiCall('/users', {
            method: 'POST',
            body: JSON.stringify(userData)
        });
        
        showAlert('mainAlert', 'User created successfully', 'success');
        closeUserModal();
        loadUsers();
    } catch (err) {
        showAlert('mainAlert', 'Error creating user: ' + err.message, 'error');
    }
});

async function deleteUser(id, username) {
    if (!confirm(`Are you sure you want to delete user "${username}"?`)) return;
    
    try {
        await apiCall(`/users/${id}`, { method: 'DELETE' });
        showAlert('mainAlert', 'User deleted successfully', 'success');
        loadUsers();
    } catch (err) {
        showAlert('mainAlert', 'Error deleting user: ' + err.message, 'error');
    }
}

// ===== UTILITIES =====
function showAlert(elementId, message, type) {
    const alert = document.getElementById(elementId);
    alert.className = `alert alert-${type} show`;
    alert.textContent = message;
    
    setTimeout(() => {
        alert.classList.remove('show');
    }, 5000);
}
