  // screens/AdminExpenses.jsx
 import React, { useState, useEffect } from 'react';
 import {
   View,
   Text,
   StyleSheet,
   ScrollView,
   TextInput,
   TouchableOpacity,
   Modal,
   ActivityIndicator,
   Alert,
   Platform,
   SafeAreaView,
   KeyboardAvoidingView,
   RefreshControl,
 } from 'react-native';
 import { Feather } from '@expo/vector-icons';
 import { LinearGradient } from 'expo-linear-gradient';
 import * as FileSystem from 'expo-file-system';
 import * as Sharing from 'expo-sharing';
 import * as XLSX from 'xlsx';
 import {
   collection,
   getDocs,
   doc,
   deleteDoc,
   addDoc,
   updateDoc,
   serverTimestamp,
   Timestamp,
   query,
   orderBy,
 } from 'firebase/firestore';
 import { db } from '../../firebase';
 
 // ==================== HELPERS ====================
 const parseNumberFromInput = (value) => {
   if (!value) return NaN;
   const cleaned = value.toString().replace(/,/g, '');
   const num = parseFloat(cleaned);
   return isNaN(num) ? NaN : num;
 };
 
 const formatDateOnly = (ts) => {
   if (!ts) return '-';
   const date = ts.toDate ? ts.toDate() : new Date(ts);
   return date.toLocaleDateString();
 };
 const formatTimeOnly = (ts) => {
   if (!ts) return '-';
   const date = ts.toDate ? ts.toDate() : new Date(ts);
   return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
 };
 const formatCurrency = (v) => `KES ${Number(v || 0).toLocaleString()}`;
 
 const exportToExcel = async (rows, sheetName, filename) => {
   try {
     if (!rows || rows.length === 0) {
       Alert.alert('No data', 'There is nothing to export.');
       return;
     }
     const ws = XLSX.utils.json_to_sheet(rows);
     const wb = XLSX.utils.book_new();
     XLSX.utils.book_append_sheet(wb, ws, sheetName);
     const base64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
 
     const uri = FileSystem.cacheDirectory + filename;
     await FileSystem.writeAsStringAsync(uri, base64, {
       encoding: FileSystem.EncodingType.Base64,
     });
 
     if (await Sharing.isAvailableAsync()) {
       await Sharing.shareAsync(uri, {
         mimeType:
           'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
         dialogTitle: 'Export Excel',
         UTI: 'org.openxmlformats.spreadsheetml.sheet',
       });
     } else {
       Alert.alert('Sharing not available', `File saved: ${uri}`);
     }
   } catch (err) {
     console.error('Export error:', err);
     Alert.alert('Export failed', String(err?.message || err));
   }
 };
 
 // ==================== UI PRIMITIVES ====================
 const Card = ({ children, style }) => (
   <View style={[styles.card, style]}>{children}</View>
 );
 
 const Field = ({ label, value, onChangeText, placeholder, keyboardType, secure }) => (
   <View style={{ marginBottom: 12 }}>
     <Text style={styles.fieldLabel}>{label}</Text>
     <TextInput
       style={styles.input}
       value={value}
       onChangeText={onChangeText}
       placeholder={placeholder}
       placeholderTextColor="#94a3b8"
       keyboardType={keyboardType || 'default'}
       secureTextEntry={!!secure}
       autoCapitalize="none"
     />
   </View>
 );
 
 const TextArea = ({ label, value, onChangeText, placeholder, rows = 3 }) => (
   <View style={{ marginBottom: 12 }}>
     <Text style={styles.fieldLabel}>{label}</Text>
     <TextInput
       style={[styles.input, { height: 24 * rows, textAlignVertical: 'top' }]}
       value={value}
       onChangeText={onChangeText}
       placeholder={placeholder}
       placeholderTextColor="#94a3b8"
       multiline
     />
   </View>
 );
 
 const SelectField = ({ label, value, onSelect, options, placeholder = 'Select' }) => {
   const [open, setOpen] = useState(false);
   return (
     <View style={{ marginBottom: 12 }}>
       <Text style={styles.fieldLabel}>{label}</Text>
       <TouchableOpacity
         style={[styles.input, styles.selectRow]}
         onPress={() => setOpen(true)}
         activeOpacity={0.7}
       >
         <Text style={{ color: value ? '#1e293b' : '#94a3b8', fontSize: 14 }}>
           {value || placeholder}
         </Text>
         <Feather name="chevron-down" size={16} color="#94a3b8" />
       </TouchableOpacity>
 
       <Modal
         visible={open}
         transparent
         animationType="fade"
         onRequestClose={() => setOpen(false)}
       >
         <TouchableOpacity
           style={styles.modalOverlay}
           activeOpacity={1}
           onPress={() => setOpen(false)}
         >
           <View style={styles.pickerCard}>
             <Text style={styles.pickerTitle}>{label}</Text>
             <ScrollView style={{ maxHeight: 360 }}>
               {options.map((opt) => (
                 <TouchableOpacity
                   key={opt}
                   style={[
                     styles.pickerOption,
                     value === opt && styles.pickerOptionActive,
                   ]}
                   onPress={() => {
                     onSelect(opt);
                     setOpen(false);
                   }}
                 >
                   <Text
                     style={[
                       styles.pickerOptionText,
                       value === opt && styles.pickerOptionTextActive,
                     ]}
                   >
                     {opt}
                   </Text>
                   {value === opt && (
                     <Feather name="check" size={16} color="#2563eb" />
                   )}
                 </TouchableOpacity>
               ))}
             </ScrollView>
           </View>
         </TouchableOpacity>
       </Modal>
     </View>
   );
 };
 
 const Pill = ({ label, color }) => (
   <View style={[styles.pill, { backgroundColor: color + '22' }]}>
     <Text style={[styles.pillText, { color }]}>{label}</Text>
   </View>
 );
 
 const EmptyState = ({ icon = 'inbox', message }) => (
   <View style={styles.emptyState}>
     <Feather name={icon} size={44} color="#cbd5e1" />
     <Text style={styles.emptyText}>{message}</Text>
   </View>
 );
 
 const DrawerModal = ({ visible, onClose, title, children, footer }) => (
   <Modal
     visible={visible}
     transparent
     animationType="slide"
     onRequestClose={onClose}
     statusBarTranslucent
   >
     <KeyboardAvoidingView
       behavior={Platform.OS === 'ios' ? 'padding' : undefined}
       style={styles.drawerOverlay}
     >
       <View style={styles.drawer}>
         <View style={styles.drawerHeader}>
           <Text style={styles.drawerTitle}>{title}</Text>
           <TouchableOpacity onPress={onClose} style={styles.drawerClose}>
             <Feather name="x" size={20} color="#64748b" />
           </TouchableOpacity>
         </View>
         <ScrollView
           style={{ flex: 1 }}
           contentContainerStyle={{ padding: 20, paddingBottom: 40 }}
           keyboardShouldPersistTaps="handled"
         >
           {children}
         </ScrollView>
         {footer && <View style={styles.drawerFooter}>{footer}</View>}
       </View>
     </KeyboardAvoidingView>
   </Modal>
 );
 
 const ConfirmModal = ({ visible, title, message, onConfirm, onCancel }) => (
   <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
     <View style={styles.modalOverlay}>
       <View style={styles.confirmCard}>
         <Text style={styles.confirmTitle}>{title}</Text>
         <Text style={styles.confirmMessage}>{message}</Text>
         <View style={styles.confirmActions}>
           <TouchableOpacity onPress={onCancel} style={styles.ghostBtn}>
             <Text style={styles.ghostBtnText}>Cancel</Text>
           </TouchableOpacity>
           <TouchableOpacity
             onPress={onConfirm}
             style={[styles.primaryBtn, { backgroundColor: '#dc2626', flex: 1 }]}
           >
             <Text style={styles.primaryBtnText}>Delete</Text>
           </TouchableOpacity>
         </View>
       </View>
     </View>
   </Modal>
 );
 
 // ==================== MAIN COMPONENT ====================
 export default function AdminExpenses() {
   const [activeTab, setActiveTab] = useState('expenses');
   const [refreshing, setRefreshing] = useState(false);
 
   // ===== EXPENSES =====
   const [expenses, setExpenses] = useState([]);
   const [loading, setLoading] = useState(true);
   const [submitting, setSubmitting] = useState(false);
   const [search, setSearch] = useState('');
   const [dateFilter, setDateFilter] = useState('all');
   const [drawerVisible, setDrawerVisible] = useState(false);
   const [editingExpense, setEditingExpense] = useState(null);
   const [deleteConfirm, setDeleteConfirm] = useState(null);
   const [formData, setFormData] = useState({
     description: '',
     amount: '',
     category: '',
     paymentMethod: '',
     expenseDateTime: '',
     authorizedBy: '',
     notes: '',
   });
 
   const categories = [
     'Inventory Purchase',
     'Utilities (Electricity, Water)',
     'Rent',
     'Salaries & Wages',
     'Marketing & Advertising',
     'Maintenance & Repairs',
     'Packaging & Supplies',
     'Transport & Logistics',
     'Bank Charges',
     'Insurance',
     'Taxes & Licenses',
     'Loan Repayment',
     'Miscellaneous',
   ];
   const paymentMethods = [
     'Cash',
     'Bank Transfer',
     'Credit Card',
     'Mobile Money',
     'Cheque',
     'Other',
   ];
 
   // ===== SUPPLIERS =====
   const [supplierPurchases, setSupplierPurchases] = useState([]);
   const [loadingSuppliers, setLoadingSuppliers] = useState(false);
   const [supplierSearch, setSupplierSearch] = useState('');
   const [supplierDrawerVisible, setSupplierDrawerVisible] = useState(false);
   const [editingSupplier, setEditingSupplier] = useState(null);
   const [deleteSupplierConfirm, setDeleteSupplierConfirm] = useState(null);
   const [supplierFormData, setSupplierFormData] = useState({
     supplierName: '',
     productTitle: '',
     quantity: '',
     unitCost: '',
     totalCost: '',
     amountPaid: '0',
     paymentStatus: 'credit',
     dueDate: '',
     authorizedBy: '',
     notes: '',
   });
   const [supplierSubmitting, setSupplierSubmitting] = useState(false);
   const [paymentModal, setPaymentModal] = useState(null);
   const [paymentAmount, setPaymentAmount] = useState('');
   const [paymentMethodForSupplier, setPaymentMethodForSupplier] = useState('Bank Transfer');
   const [paymentNotes, setPaymentNotes] = useState('');
   const [processingPayment, setProcessingPayment] = useState(false);
 
   // ===== DEBTS =====
   const [debts, setDebts] = useState([]);
   const [loadingDebts, setLoadingDebts] = useState(false);
   const [debtSearch, setDebtSearch] = useState('');
   const [debtDrawerVisible, setDebtDrawerVisible] = useState(false);
   const [editingDebt, setEditingDebt] = useState(null);
   const [deleteDebtConfirm, setDeleteDebtConfirm] = useState(null);
   const [debtSubmitting, setDebtSubmitting] = useState(false);
   const [debtFormData, setDebtFormData] = useState({
     creditor: '',
     type: 'bank',
     principal: '',
     interestRate: '',
     totalAmount: '',
     amountPaid: '0',
     dueDate: '',
     status: 'active',
     authorizedBy: '',
     notes: '',
   });
   const [debtPaymentModal, setDebtPaymentModal] = useState(null);
   const [debtPaymentAmount, setDebtPaymentAmount] = useState('');
   const [debtPaymentMethod, setDebtPaymentMethod] = useState('Bank Transfer');
   const [debtPaymentNotes, setDebtPaymentNotes] = useState('');
   const [processingDebtPayment, setProcessingDebtPayment] = useState(false);
   const [debtCurrentPage, setDebtCurrentPage] = useState(1);
   const debtItemsPerPage = 10;
 
   // ===== SALARIES =====
   const [workers, setWorkers] = useState([]);
   const [loadingWorkers, setLoadingWorkers] = useState(false);
   const [salaryPayments, setSalaryPayments] = useState([]);
   const [loadingPayments, setLoadingPayments] = useState(false);
   const [workerSearch, setWorkerSearch] = useState('');
   const [salaryFilterWorker, setSalaryFilterWorker] = useState('all');
   const [workerDrawerVisible, setWorkerDrawerVisible] = useState(false);
   const [editingWorker, setEditingWorker] = useState(null);
   const [deleteWorkerConfirm, setDeleteWorkerConfirm] = useState(null);
   const [workerFormData, setWorkerFormData] = useState({
     name: '',
     position: '',
     baseSalary: '',
     phone: '',
     email: '',
     hiredDate: '',
     isActive: true,
   });
   const [workerSubmitting, setWorkerSubmitting] = useState(false);
   const [salaryPaymentDrawer, setSalaryPaymentDrawer] = useState(false);
   const [selectedWorkerForPayment, setSelectedWorkerForPayment] = useState(null);
   const [salaryPaymentAmount, setSalaryPaymentAmount] = useState('');
   const [salaryPaymentMethod, setSalaryPaymentMethod] = useState('Cash');
   const [salaryPaymentNotes, setSalaryPaymentNotes] = useState('');
   const [salaryPaymentAuthorizedBy, setSalaryPaymentAuthorizedBy] = useState('');
   const [processingSalaryPayment, setProcessingSalaryPayment] = useState(false);
   const [salaryPaymentsCurrentPage, setSalaryPaymentsCurrentPage] = useState(1);
   const salaryPaymentsPerPage = 10;
 
   // ===== COMMON =====
   const [products, setProducts] = useState([]);
 
   useEffect(() => {
     fetchExpenses();
     fetchSupplierPurchases();
     fetchDebts();
     fetchProducts();
     fetchWorkers();
     fetchSalaryPayments();
   }, []);
 
   // ========== EXPENSES ==========
   const fetchExpenses = async () => {
     try {
       const snapshot = await getDocs(collection(db, 'expenses'));
       const expensesData = snapshot.docs.map((d) => {
         const data = d.data();
         return {
           id: d.id,
           ...data,
           amount: data.amount || 0,
           authorizedBy: data.authorizedBy || '',
         };
       });
       expensesData.sort((a, b) => {
         if (a.expenseTimestamp && b.expenseTimestamp) {
           return b.expenseTimestamp.toDate() - a.expenseTimestamp.toDate();
         }
         return 0;
       });
       setExpenses(expensesData);
     } catch (error) {
       console.error('Error fetching expenses:', error);
     } finally {
       setLoading(false);
       setRefreshing(false);
     }
   };
 
   const getFilteredByDate = (list) => {
     const now = new Date();
     const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
     const startOfWeek = new Date(today);
     startOfWeek.setDate(today.getDate() - today.getDay());
     const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
     return list.filter((exp) => {
       if (!exp.expenseTimestamp) return dateFilter === 'all';
       const expDate = exp.expenseTimestamp.toDate();
       const expDateOnly = new Date(expDate.getFullYear(), expDate.getMonth(), expDate.getDate());
       switch (dateFilter) {
         case 'today':
           return expDateOnly.getTime() === today.getTime();
         case 'week':
           return expDateOnly >= startOfWeek && expDateOnly <= today;
         case 'month':
           return expDateOnly >= startOfMonth && expDateOnly <= today;
         default:
           return true;
       }
     });
   };
 
   const handleExpenseSubmit = async () => {
     if (
       !formData.description ||
       !formData.amount ||
       !formData.category ||
       !formData.paymentMethod ||
       !formData.expenseDateTime ||
       !formData.authorizedBy
     ) {
       Alert.alert('Missing fields', 'Please fill all required fields');
       return;
     }
     setSubmitting(true);
     try {
       const expenseDate = new Date(formData.expenseDateTime);
       const expenseTimestamp = Timestamp.fromDate(expenseDate);
       const expenseData = {
         description: formData.description,
         amount: parseFloat(formData.amount),
         category: formData.category,
         paymentMethod: formData.paymentMethod,
         expenseTimestamp,
         authorizedBy: formData.authorizedBy,
         notes: formData.notes || '',
         updatedAt: serverTimestamp(),
       };
       if (editingExpense) {
         await updateDoc(doc(db, 'expenses', editingExpense.id), expenseData);
       } else {
         expenseData.createdAt = serverTimestamp();
         await addDoc(collection(db, 'expenses'), expenseData);
       }
       setDrawerVisible(false);
       resetExpenseForm();
       fetchExpenses();
     } catch (error) {
       console.error('Error saving expense:', error);
       Alert.alert('Error', 'Failed to save expense');
     } finally {
       setSubmitting(false);
     }
   };
 
   const handleExpenseDelete = async (expense) => {
     try {
       await deleteDoc(doc(db, 'expenses', expense.id));
       setExpenses((prev) => prev.filter((e) => e.id !== expense.id));
       setDeleteConfirm(null);
     } catch (error) {
       console.error('Error deleting expense:', error);
       Alert.alert('Error', 'Failed to delete expense');
     }
   };
 
   const resetExpenseForm = () => {
     setFormData({
       description: '',
       amount: '',
       category: '',
       paymentMethod: '',
       expenseDateTime: '',
       authorizedBy: '',
       notes: '',
     });
     setEditingExpense(null);
   };
 
   const openExpenseDrawer = (expense = null) => {
     if (expense) {
       let dateTimeStr = '';
       if (expense.expenseTimestamp) {
         const date = expense.expenseTimestamp.toDate();
         dateTimeStr = date.toISOString().slice(0, 16);
       }
       setEditingExpense(expense);
       setFormData({
         description: expense.description || '',
         amount: expense.amount?.toString() || '',
         category: expense.category || '',
         paymentMethod: expense.paymentMethod || '',
         expenseDateTime: dateTimeStr,
         authorizedBy: expense.authorizedBy || '',
         notes: expense.notes || '',
       });
     } else {
       resetExpenseForm();
     }
     setDrawerVisible(true);
   };
 
   let filteredExpenses = expenses.filter(
     (exp) =>
       exp.description?.toLowerCase().includes(search.toLowerCase()) ||
       exp.category?.toLowerCase().includes(search.toLowerCase()) ||
       exp.paymentMethod?.toLowerCase().includes(search.toLowerCase()) ||
       exp.authorizedBy?.toLowerCase().includes(search.toLowerCase()) ||
       exp.notes?.toLowerCase().includes(search.toLowerCase())
   );
   filteredExpenses = getFilteredByDate(filteredExpenses);
   filteredExpenses.sort((a, b) => {
     if (a.expenseTimestamp && b.expenseTimestamp) {
       return b.expenseTimestamp.toDate() - a.expenseTimestamp.toDate();
     }
     return 0;
   });
   const totalExpenses = filteredExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);
 
   const exportExpensesToExcel = () => {
     const rows = filteredExpenses.map((exp) => ({
       Description: exp.description,
       Category: exp.category,
       'Amount (KES)': exp.amount,
       'Payment Method': exp.paymentMethod,
       'Date & Time': exp.expenseTimestamp ? exp.expenseTimestamp.toDate().toLocaleString() : '',
       'Authorized By': exp.authorizedBy || '',
       Notes: exp.notes || '',
     }));
     exportToExcel(rows, 'Expenses', `expenses_${new Date().toISOString().slice(0, 10)}.xlsx`);
   };
 
   // ========== SUPPLIERS ==========
   const fetchProducts = async () => {
     try {
       const snapshot = await getDocs(collection(db, 'products'));
       setProducts(
         snapshot.docs.map((d) => ({
           id: d.id,
           title: d.data().title,
           productNo: d.data().productNo,
           price: d.data().price,
           costPrice: d.data().costPrice,
         }))
       );
     } catch (error) {
       console.error('Error fetching products:', error);
     }
   };
 
   const fetchSupplierPurchases = async () => {
     setLoadingSuppliers(true);
     try {
       const snapshot = await getDocs(collection(db, 'supplier_purchases'));
       const purchases = snapshot.docs.map((d) => {
         const data = d.data();
         return {
           id: d.id,
           ...data,
           createdAt: data.createdAt?.toDate?.() || new Date(data.createdAt),
           dueDate: data.dueDate ? data.dueDate.toDate() : null,
           amountPaid: data.amountPaid || 0,
           remainingBalance: (data.totalCost || 0) - (data.amountPaid || 0),
         };
       });
       purchases.sort((a, b) => b.createdAt - a.createdAt);
       setSupplierPurchases(purchases);
     } catch (error) {
       console.error('Error fetching supplier purchases:', error);
     } finally {
       setLoadingSuppliers(false);
       setRefreshing(false);
     }
   };
 
   useEffect(() => {
     const qty = parseNumberFromInput(supplierFormData.quantity);
     const cost = parseNumberFromInput(supplierFormData.unitCost);
     if (!isNaN(qty) && !isNaN(cost)) {
       setSupplierFormData((prev) => ({ ...prev, totalCost: (qty * cost).toString() }));
     } else {
       setSupplierFormData((prev) => ({ ...prev, totalCost: '0' }));
     }
   }, [supplierFormData.quantity, supplierFormData.unitCost]);
 
   const handleSupplierSubmit = async () => {
     const qty = parseNumberFromInput(supplierFormData.quantity);
     const unitCost = parseNumberFromInput(supplierFormData.unitCost);
     if (
       !supplierFormData.supplierName ||
       !supplierFormData.productTitle ||
       isNaN(qty) ||
       qty <= 0 ||
       isNaN(unitCost) ||
       unitCost <= 0 ||
       !supplierFormData.authorizedBy
     ) {
       Alert.alert('Missing fields', 'Please fill all required fields with valid values.');
       return;
     }
     const total = qty * unitCost;
     let amountPaid = parseNumberFromInput(supplierFormData.amountPaid);
     if (isNaN(amountPaid)) amountPaid = 0;
     if (amountPaid > total) amountPaid = total;
     const remaining = total - amountPaid;
     const paymentStatus = remaining === 0 ? 'paid' : amountPaid > 0 ? 'partial' : 'credit';
 
     setSupplierSubmitting(true);
     try {
       const purchaseData = {
         supplierName: supplierFormData.supplierName,
         productTitle: supplierFormData.productTitle,
         quantity: qty,
         unitCost,
         totalCost: total,
         amountPaid,
         paymentStatus,
         dueDate: supplierFormData.dueDate ? new Date(supplierFormData.dueDate) : null,
         authorizedBy: supplierFormData.authorizedBy,
         notes: supplierFormData.notes || '',
         createdAt: serverTimestamp(),
         updatedAt: serverTimestamp(),
       };
       let purchaseId;
       if (editingSupplier) {
         await updateDoc(doc(db, 'supplier_purchases', editingSupplier.id), purchaseData);
         purchaseId = editingSupplier.id;
       } else {
         const ref = await addDoc(collection(db, 'supplier_purchases'), purchaseData);
         purchaseId = ref.id;
       }
 
       if (amountPaid > 0) {
         await addDoc(collection(db, 'expenses'), {
           description: `Supplier: ${supplierFormData.supplierName}, Product: ${supplierFormData.productTitle}, Qty: ${qty} (Partial payment)`,
           amount: amountPaid,
           category: 'Inventory Purchase',
           paymentMethod: 'Bank Transfer',
           expenseTimestamp: Timestamp.fromDate(new Date()),
           authorizedBy: supplierFormData.authorizedBy,
           notes: `Auto-generated from supplier purchase ${purchaseId} - Payment of ${amountPaid}`,
           createdAt: serverTimestamp(),
           updatedAt: serverTimestamp(),
         });
       }
 
       setSupplierDrawerVisible(false);
       resetSupplierForm();
       fetchSupplierPurchases();
       fetchExpenses();
     } catch (error) {
       console.error('Error saving supplier purchase:', error);
       Alert.alert('Error', 'Failed to save supplier purchase');
     } finally {
       setSupplierSubmitting(false);
     }
   };
 
   const recordSupplierPayment = async () => {
     if (!paymentModal) return;
     const purchase = paymentModal.purchase;
     const amount = parseNumberFromInput(paymentAmount);
     if (isNaN(amount) || amount <= 0) {
       Alert.alert('Invalid amount', 'Please enter a valid amount');
       return;
     }
     const currentPaid = purchase.amountPaid || 0;
     const remaining = purchase.totalCost - currentPaid;
     if (amount > remaining) {
       Alert.alert('Too much', `Payment cannot exceed remaining balance of KES ${remaining.toLocaleString()}`);
       return;
     }
     setProcessingPayment(true);
     try {
       const newPaid = currentPaid + amount;
       const newStatus = newPaid === purchase.totalCost ? 'paid' : 'partial';
       await updateDoc(doc(db, 'supplier_purchases', purchase.id), {
         amountPaid: newPaid,
         paymentStatus: newStatus,
         updatedAt: serverTimestamp(),
       });
       await addDoc(collection(db, 'expenses'), {
         description: `Supplier: ${purchase.supplierName}, Product: ${purchase.productTitle} - Payment of KES ${amount}`,
         amount,
         category: 'Inventory Purchase',
         paymentMethod: paymentMethodForSupplier,
         expenseTimestamp: Timestamp.fromDate(new Date()),
         authorizedBy: purchase.authorizedBy,
         notes: paymentNotes || `Payment against purchase ${purchase.id}`,
         createdAt: serverTimestamp(),
         updatedAt: serverTimestamp(),
       });
       await fetchSupplierPurchases();
       await fetchExpenses();
       setPaymentModal(null);
       setPaymentAmount('');
       setPaymentMethodForSupplier('Bank Transfer');
       setPaymentNotes('');
       Alert.alert('Success', 'Payment recorded successfully');
     } catch (error) {
       console.error('Error recording payment:', error);
       Alert.alert('Error', 'Failed to record payment');
     } finally {
       setProcessingPayment(false);
     }
   };
 
   const deleteSupplierPurchase = async (purchase) => {
     try {
       await deleteDoc(doc(db, 'supplier_purchases', purchase.id));
       fetchSupplierPurchases();
       setDeleteSupplierConfirm(null);
     } catch (error) {
       console.error('Error deleting supplier purchase:', error);
       Alert.alert('Error', 'Failed to delete');
     }
   };
 
   const resetSupplierForm = () => {
     setSupplierFormData({
       supplierName: '',
       productTitle: '',
       quantity: '',
       unitCost: '',
       totalCost: '',
       amountPaid: '0',
       paymentStatus: 'credit',
       dueDate: '',
       authorizedBy: '',
       notes: '',
     });
     setEditingSupplier(null);
   };
 
   const openSupplierDrawer = (purchase = null) => {
     if (purchase) {
       setEditingSupplier(purchase);
       setSupplierFormData({
         supplierName: purchase.supplierName || '',
         productTitle: purchase.productTitle || '',
         quantity: purchase.quantity?.toString() || '',
         unitCost: purchase.unitCost?.toString() || '',
         totalCost: purchase.totalCost?.toString() || '',
         amountPaid: (purchase.amountPaid || 0).toString(),
         paymentStatus: purchase.paymentStatus || 'credit',
         dueDate: purchase.dueDate ? purchase.dueDate.toISOString().slice(0, 10) : '',
         authorizedBy: purchase.authorizedBy || '',
         notes: purchase.notes || '',
       });
     } else {
       resetSupplierForm();
     }
     setSupplierDrawerVisible(true);
   };
 
   const filteredSupplierPurchases = supplierPurchases.filter(
     (p) =>
       p.supplierName?.toLowerCase().includes(supplierSearch.toLowerCase()) ||
       p.productTitle?.toLowerCase().includes(supplierSearch.toLowerCase()) ||
       p.authorizedBy?.toLowerCase().includes(supplierSearch.toLowerCase())
   );
   const totalOutstandingCredit = filteredSupplierPurchases.reduce(
     (sum, p) => sum + (p.remainingBalance || 0),
     0
   );
 
   const exportSuppliersToExcel = () => {
     const rows = filteredSupplierPurchases.map((p) => ({
       Supplier: p.supplierName,
       Product: p.productTitle,
       Quantity: p.quantity,
       'Unit Cost (KES)': p.unitCost,
       'Total Cost (KES)': p.totalCost,
       'Amount Paid (KES)': p.amountPaid,
       'Remaining Balance (KES)': p.remainingBalance,
       Status: p.paymentStatus,
       'Due Date': p.dueDate ? p.dueDate.toLocaleDateString() : '',
       'Authorized By': p.authorizedBy,
       Notes: p.notes || '',
       'Date Created': new Date(p.createdAt).toLocaleDateString(),
     }));
     exportToExcel(rows, 'Supplier Purchases', `supplier_purchases_${new Date().toISOString().slice(0, 10)}.xlsx`);
   };
 
   // ========== DEBTS ==========
   const fetchDebts = async () => {
     setLoadingDebts(true);
     try {
       const snapshot = await getDocs(collection(db, 'debts'));
       const debtsData = snapshot.docs.map((d) => {
         const data = d.data();
         let dueDateObj = null;
         if (data.dueDate) {
           dueDateObj = data.dueDate.toDate ? data.dueDate.toDate() : new Date(data.dueDate);
         }
         return {
           id: d.id,
           ...data,
           principal: data.principal || 0,
           interestRate: data.interestRate || 0,
           totalAmount: data.totalAmount || 0,
           amountPaid: data.amountPaid || 0,
           remainingBalance: (data.totalAmount || 0) - (data.amountPaid || 0),
           dueDate: dueDateObj,
           createdAt: data.createdAt?.toDate?.() || new Date(data.createdAt),
           status: data.status || 'active',
         };
       });
       debtsData.sort((a, b) => b.createdAt - a.createdAt);
       setDebts(debtsData);
     } catch (error) {
       console.error('Error fetching debts:', error);
     } finally {
       setLoadingDebts(false);
       setRefreshing(false);
     }
   };
 
   useEffect(() => {
     const principal = parseNumberFromInput(debtFormData.principal);
     const rate = parseNumberFromInput(debtFormData.interestRate);
     if (!isNaN(principal) && !isNaN(rate)) {
       const total = principal + (principal * rate) / 100;
       setDebtFormData((prev) => ({ ...prev, totalAmount: total.toString() }));
     } else {
       setDebtFormData((prev) => ({ ...prev, totalAmount: '0' }));
     }
   }, [debtFormData.principal, debtFormData.interestRate]);
 
   const handleDebtSubmit = async () => {
     const principal = parseNumberFromInput(debtFormData.principal);
     const totalAmount = parseNumberFromInput(debtFormData.totalAmount);
     let amountPaid = parseNumberFromInput(debtFormData.amountPaid);
     if (!debtFormData.creditor || isNaN(principal) || principal <= 0 || !debtFormData.authorizedBy) {
       Alert.alert('Missing fields', 'Please fill Creditor, Principal and Authorized By');
       return;
     }
     if (isNaN(amountPaid)) amountPaid = 0;
     if (amountPaid > totalAmount) amountPaid = totalAmount;
     const remaining = totalAmount - amountPaid;
     const status = remaining === 0 ? 'paid' : 'active';
 
     setDebtSubmitting(true);
     try {
       const debtData = {
         creditor: debtFormData.creditor,
         type: debtFormData.type,
         principal,
         interestRate: parseNumberFromInput(debtFormData.interestRate) || 0,
         totalAmount,
         amountPaid,
         remainingBalance: remaining,
         dueDate: debtFormData.dueDate ? new Date(debtFormData.dueDate) : null,
         status,
         authorizedBy: debtFormData.authorizedBy,
         notes: debtFormData.notes || '',
         createdAt: serverTimestamp(),
         updatedAt: serverTimestamp(),
       };
       let debtId;
       if (editingDebt) {
         await updateDoc(doc(db, 'debts', editingDebt.id), debtData);
         debtId = editingDebt.id;
       } else {
         const ref = await addDoc(collection(db, 'debts'), debtData);
         debtId = ref.id;
       }
       if (amountPaid > 0) {
         await addDoc(collection(db, 'expenses'), {
           description: `Debt Repayment: ${debtFormData.creditor} (${debtFormData.type}) - Principal: ${principal}, Interest: ${(
             (principal * (parseNumberFromInput(debtFormData.interestRate) || 0)) / 100
           ).toFixed(2)}`,
           amount: amountPaid,
           category: 'Loan Repayment',
           paymentMethod: 'Bank Transfer',
           expenseTimestamp: Timestamp.fromDate(new Date()),
           authorizedBy: debtFormData.authorizedBy,
           notes: `Auto-generated from debt ${debtId} - Initial payment of ${amountPaid}`,
           createdAt: serverTimestamp(),
           updatedAt: serverTimestamp(),
         });
       }
       setDebtDrawerVisible(false);
       resetDebtForm();
       fetchDebts();
       fetchExpenses();
     } catch (error) {
       console.error('Error saving debt:', error);
       Alert.alert('Error', 'Failed to save debt record');
     } finally {
       setDebtSubmitting(false);
     }
   };
 
   const recordDebtPayment = async () => {
     if (!debtPaymentModal) return;
     const debt = debtPaymentModal.debt;
     const amount = parseNumberFromInput(debtPaymentAmount);
     if (isNaN(amount) || amount <= 0) {
       Alert.alert('Invalid amount', 'Please enter a valid amount');
       return;
     }
     const currentPaid = debt.amountPaid || 0;
     const remaining = debt.totalAmount - currentPaid;
     if (amount > remaining) {
       Alert.alert('Too much', `Payment cannot exceed remaining balance of KES ${remaining.toLocaleString()}`);
       return;
     }
     setProcessingDebtPayment(true);
     try {
       const newPaid = currentPaid + amount;
       const newRemaining = debt.totalAmount - newPaid;
       const newStatus = newRemaining === 0 ? 'paid' : 'active';
       await updateDoc(doc(db, 'debts', debt.id), {
         amountPaid: newPaid,
         remainingBalance: newRemaining,
         status: newStatus,
         updatedAt: serverTimestamp(),
       });
       await addDoc(collection(db, 'expenses'), {
         description: `Debt Repayment: ${debt.creditor} (${debt.type}) - Payment of KES ${amount}`,
         amount,
         category: 'Loan Repayment',
         paymentMethod: debtPaymentMethod,
         expenseTimestamp: Timestamp.fromDate(new Date()),
         authorizedBy: debt.authorizedBy,
         notes: debtPaymentNotes || `Payment against debt ${debt.id}`,
         createdAt: serverTimestamp(),
         updatedAt: serverTimestamp(),
       });
       await fetchDebts();
       await fetchExpenses();
       setDebtPaymentModal(null);
       setDebtPaymentAmount('');
       setDebtPaymentMethod('Bank Transfer');
       setDebtPaymentNotes('');
       Alert.alert('Success', 'Payment recorded successfully');
     } catch (error) {
       console.error('Error recording debt payment:', error);
       Alert.alert('Error', 'Failed to record payment');
     } finally {
       setProcessingDebtPayment(false);
     }
   };
 
   const deleteDebt = async (debt) => {
     try {
       await deleteDoc(doc(db, 'debts', debt.id));
       fetchDebts();
       setDeleteDebtConfirm(null);
     } catch (error) {
       console.error('Error deleting debt:', error);
       Alert.alert('Error', 'Failed to delete debt');
     }
   };
 
   const resetDebtForm = () => {
     setDebtFormData({
       creditor: '',
       type: 'bank',
       principal: '',
       interestRate: '',
       totalAmount: '',
       amountPaid: '0',
       dueDate: '',
       status: 'active',
       authorizedBy: '',
       notes: '',
     });
     setEditingDebt(null);
   };
 
   const openDebtDrawer = (debt = null) => {
     if (debt) {
       setEditingDebt(debt);
       setDebtFormData({
         creditor: debt.creditor || '',
         type: debt.type || 'bank',
         principal: debt.principal?.toString() || '',
         interestRate: debt.interestRate?.toString() || '',
         totalAmount: debt.totalAmount?.toString() || '',
         amountPaid: debt.amountPaid?.toString() || '0',
         dueDate: debt.dueDate ? debt.dueDate.toISOString().slice(0, 10) : '',
         status: debt.status || 'active',
         authorizedBy: debt.authorizedBy || '',
         notes: debt.notes || '',
       });
     } else {
       resetDebtForm();
     }
     setDebtDrawerVisible(true);
   };
 
   const filteredDebts = debts.filter(
     (d) =>
       d.creditor?.toLowerCase().includes(debtSearch.toLowerCase()) ||
       d.type?.toLowerCase().includes(debtSearch.toLowerCase()) ||
       d.authorizedBy?.toLowerCase().includes(debtSearch.toLowerCase())
   );
   const totalDebtOutstanding = filteredDebts.reduce((sum, d) => sum + (d.remainingBalance || 0), 0);
   const totalDebtPrincipal = filteredDebts.reduce((sum, d) => sum + (d.principal || 0), 0);
   const debtTotalPages = Math.ceil(filteredDebts.length / debtItemsPerPage);
   const paginatedDebts = filteredDebts.slice(
     (debtCurrentPage - 1) * debtItemsPerPage,
     debtCurrentPage * debtItemsPerPage
   );
 
   const exportDebtsToExcel = () => {
     const rows = filteredDebts.map((d) => ({
       Creditor: d.creditor,
       Type: d.type,
       'Principal (KES)': d.principal,
       'Interest Rate (%)': d.interestRate,
       'Total Amount (KES)': d.totalAmount,
       'Amount Paid (KES)': d.amountPaid,
       'Remaining Balance (KES)': d.remainingBalance,
       Status: d.status,
       'Due Date': d.dueDate ? d.dueDate.toLocaleDateString() : '',
       'Authorized By': d.authorizedBy,
       Notes: d.notes || '',
       'Date Created': new Date(d.createdAt).toLocaleDateString(),
     }));
     exportToExcel(rows, 'Debts', `debts_${new Date().toISOString().slice(0, 10)}.xlsx`);
   };
 
   // ========== WORKERS / SALARIES ==========
   const fetchWorkers = async () => {
     setLoadingWorkers(true);
     try {
       const q = query(collection(db, 'employees'), orderBy('name', 'asc'));
       const snapshot = await getDocs(q);
       setWorkers(
         snapshot.docs.map((d) => ({
           id: d.id,
           ...d.data(),
           hiredDate: d.data().hiredDate ? d.data().hiredDate.toDate() : null,
           baseSalary: d.data().baseSalary || 0,
         }))
       );
     } catch (error) {
       console.error('Error fetching workers:', error);
     } finally {
       setLoadingWorkers(false);
       setRefreshing(false);
     }
   };
 
   const fetchSalaryPayments = async () => {
     setLoadingPayments(true);
     try {
       const q = query(collection(db, 'salary_payments'), orderBy('paymentDate', 'desc'));
       const snapshot = await getDocs(q);
       setSalaryPayments(
         snapshot.docs.map((d) => ({
           id: d.id,
           ...d.data(),
           paymentDate: d.data().paymentDate?.toDate?.() || new Date(d.data().paymentDate),
         }))
       );
     } catch (error) {
       console.error('Error fetching salary payments:', error);
     } finally {
       setLoadingPayments(false);
     }
   };
 
   const handleWorkerSubmit = async () => {
     if (!workerFormData.name || !workerFormData.position || !workerFormData.baseSalary) {
       Alert.alert('Missing fields', 'Please fill Name, Position and Base Salary');
       return;
     }
     setWorkerSubmitting(true);
     try {
       const workerData = {
         name: workerFormData.name,
         position: workerFormData.position,
         baseSalary: parseFloat(workerFormData.baseSalary),
         phone: workerFormData.phone || '',
         email: workerFormData.email || '',
         hiredDate: workerFormData.hiredDate ? Timestamp.fromDate(new Date(workerFormData.hiredDate)) : null,
         isActive: workerFormData.isActive,
         updatedAt: serverTimestamp(),
       };
       if (editingWorker) {
         await updateDoc(doc(db, 'employees', editingWorker.id), workerData);
       } else {
         workerData.createdAt = serverTimestamp();
         await addDoc(collection(db, 'employees'), workerData);
       }
       setWorkerDrawerVisible(false);
       resetWorkerForm();
       fetchWorkers();
     } catch (error) {
       console.error('Error saving worker:', error);
       Alert.alert('Error', 'Failed to save worker');
     } finally {
       setWorkerSubmitting(false);
     }
   };
 
   const deleteWorker = async (worker) => {
     try {
       await deleteDoc(doc(db, 'employees', worker.id));
       fetchWorkers();
       setDeleteWorkerConfirm(null);
     } catch (error) {
       console.error('Error deleting worker:', error);
       Alert.alert('Error', 'Failed to delete worker');
     }
   };
 
   const resetWorkerForm = () => {
     setWorkerFormData({
       name: '',
       position: '',
       baseSalary: '',
       phone: '',
       email: '',
       hiredDate: '',
       isActive: true,
     });
     setEditingWorker(null);
   };
 
   const openWorkerDrawer = (worker = null) => {
     if (worker) {
       setEditingWorker(worker);
       setWorkerFormData({
         name: worker.name || '',
         position: worker.position || '',
         baseSalary: worker.baseSalary?.toString() || '',
         phone: worker.phone || '',
         email: worker.email || '',
         hiredDate: worker.hiredDate ? worker.hiredDate.toISOString().slice(0, 10) : '',
         isActive: worker.isActive !== undefined ? worker.isActive : true,
       });
     } else {
       resetWorkerForm();
     }
     setWorkerDrawerVisible(true);
   };
 
   const recordSalaryPayment = async () => {
     if (!selectedWorkerForPayment) return;
     const amount = parseNumberFromInput(salaryPaymentAmount);
     if (isNaN(amount) || amount <= 0) {
       Alert.alert('Invalid amount', 'Please enter a valid amount');
       return;
     }
     if (!salaryPaymentAuthorizedBy) {
       Alert.alert('Missing field', 'Please enter Authorized By');
       return;
     }
     setProcessingSalaryPayment(true);
     try {
       await addDoc(collection(db, 'salary_payments'), {
         employeeId: selectedWorkerForPayment.id,
         employeeName: selectedWorkerForPayment.name,
         amount,
         paymentDate: serverTimestamp(),
         paymentMethod: salaryPaymentMethod,
         authorizedBy: salaryPaymentAuthorizedBy,
         notes: salaryPaymentNotes || '',
         createdAt: serverTimestamp(),
       });
       await addDoc(collection(db, 'expenses'), {
         description: `Salary payment - ${selectedWorkerForPayment.name} (${selectedWorkerForPayment.position})`,
         amount,
         category: 'Salaries & Wages',
         paymentMethod: salaryPaymentMethod,
         expenseTimestamp: Timestamp.fromDate(new Date()),
         authorizedBy: salaryPaymentAuthorizedBy,
         notes: salaryPaymentNotes || `Salary for ${selectedWorkerForPayment.name}`,
         createdAt: serverTimestamp(),
         updatedAt: serverTimestamp(),
       });
       await fetchSalaryPayments();
       await fetchExpenses();
       setSalaryPaymentDrawer(false);
       setSelectedWorkerForPayment(null);
       setSalaryPaymentAmount('');
       setSalaryPaymentMethod('Cash');
       setSalaryPaymentNotes('');
       setSalaryPaymentAuthorizedBy('');
       Alert.alert('Success', 'Salary payment recorded successfully');
     } catch (error) {
       console.error('Error recording salary payment:', error);
       Alert.alert('Error', 'Failed to record salary payment');
     } finally {
       setProcessingSalaryPayment(false);
     }
   };
 
   const filteredWorkers = workers.filter(
     (w) =>
       w.name?.toLowerCase().includes(workerSearch.toLowerCase()) ||
       w.position?.toLowerCase().includes(workerSearch.toLowerCase())
   );
   const filteredSalaryPayments = salaryPayments.filter((p) =>
     salaryFilterWorker === 'all' ? true : p.employeeId === salaryFilterWorker
   );
   const salaryPaymentsTotalPages = Math.ceil(filteredSalaryPayments.length / salaryPaymentsPerPage);
   const paginatedSalaryPayments = filteredSalaryPayments.slice(
     (salaryPaymentsCurrentPage - 1) * salaryPaymentsPerPage,
     salaryPaymentsCurrentPage * salaryPaymentsPerPage
   );
 
   const exportSalaryPaymentsToExcel = () => {
     const rows = filteredSalaryPayments.map((p) => ({
       Employee: p.employeeName,
       'Amount (KES)': p.amount,
       'Payment Date': p.paymentDate.toLocaleDateString(),
       'Payment Method': p.paymentMethod,
       'Authorized By': p.authorizedBy,
       Notes: p.notes || '',
     }));
     exportToExcel(rows, 'Salary Payments', `salary_payments_${new Date().toISOString().slice(0, 10)}.xlsx`);
   };
 
   const onRefresh = () => {
     setRefreshing(true);
     fetchExpenses();
     fetchSupplierPurchases();
     fetchDebts();
     fetchWorkers();
     fetchSalaryPayments();
   };
 
   // ========== LOADING ==========
   if (loading && activeTab === 'expenses') {
     return (
       <SafeAreaView style={styles.safeArea}>
         <View style={styles.loadingContainer}>
           <LinearGradient
             colors={['#3b82f6', '#6366f1']}
             style={styles.loadingSpinner}
             start={{ x: 0, y: 0 }}
             end={{ x: 1, y: 1 }}
           >
             <ActivityIndicator size="large" color="#fff" />
           </LinearGradient>
           <Text style={styles.loadingText}>Loading expenses...</Text>
         </View>
       </SafeAreaView>
     );
   }
 
   // ========== RENDER ==========
   return (
     <SafeAreaView style={styles.safeArea}>
       {/* Tabs */}
       <View style={styles.tabsWrapper}>
         <ScrollView
           horizontal
           showsHorizontalScrollIndicator={false}
           contentContainerStyle={styles.tabsScroll}
         >
           {[
             { id: 'expenses', label: 'Expenses', icon: 'dollar-sign' },
             { id: 'suppliers', label: 'Suppliers', icon: 'truck' },
             { id: 'debts', label: 'Debts', icon: 'briefcase' },
             { id: 'salaries', label: 'Salaries', icon: 'users' },
           ].map((tab) => {
             const active = activeTab === tab.id;
             return (
               <TouchableOpacity
                 key={tab.id}
                 style={[styles.tabBtn, active && styles.tabBtnActive]}
                 onPress={() => setActiveTab(tab.id)}
               >
                 <Feather name={tab.icon} size={14} color={active ? '#2563eb' : '#64748b'} />
                 <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                   {tab.label}
                 </Text>
               </TouchableOpacity>
             );
           })}
         </ScrollView>
       </View>
 
       <ScrollView
         style={{ flex: 1 }}
         contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
         refreshControl={
           <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={['#2563eb']} />
         }
         keyboardShouldPersistTaps="handled"
       >
         {/* ================= EXPENSES TAB ================= */}
         {activeTab === 'expenses' && (
           <>
             <View style={styles.sectionHeader}>
               <View style={{ flex: 1 }}>
                 <Text style={styles.sectionTitle}>Expense Tracker</Text>
                 <Text style={styles.sectionSubtitle}>Manage all paid expenses</Text>
               </View>
               <TouchableOpacity style={styles.addBtn} onPress={() => openExpenseDrawer()}>
                 <Feather name="plus" size={16} color="#fff" />
                 <Text style={styles.addBtnText}>Add</Text>
               </TouchableOpacity>
             </View>
 
             <LinearGradient
               colors={['#dbeafe', '#e0e7ff']}
               style={styles.summaryCard}
               start={{ x: 0, y: 0 }}
               end={{ x: 1, y: 1 }}
             >
               <View style={styles.summaryIcon}>
                 <Feather name="dollar-sign" size={22} color="#2563eb" />
               </View>
               <View style={{ flex: 1 }}>
                 <Text style={styles.summaryLabel}>Total Expenses (filtered)</Text>
                 <Text style={styles.summaryValue}>{formatCurrency(totalExpenses)}</Text>
               </View>
             </LinearGradient>
 
             <View style={styles.searchRow}>
               <View style={styles.searchBox}>
                 <Feather name="search" size={16} color="#94a3b8" />
                 <TextInput
                   style={styles.searchInput}
                   value={search}
                   onChangeText={setSearch}
                   placeholder="Search expenses..."
                   placeholderTextColor="#94a3b8"
                 />
               </View>
               <TouchableOpacity
                 style={styles.iconBtn}
                 onPress={() => {
                   const filters = ['all', 'today', 'week', 'month'];
                   const labels = {
                     all: 'All',
                     today: 'Today',
                     week: 'This Week',
                     month: 'This Month',
                   };
                   Alert.alert(
                     'Filter by date',
                     '',
                     filters.map((f) => ({
                       text: labels[f] + (dateFilter === f ? ' ✓' : ''),
                       onPress: () => setDateFilter(f),
                     }))
                   );
                 }}
               >
                 <Feather name="filter" size={16} color="#2563eb" />
               </TouchableOpacity>
               <TouchableOpacity
                 style={[styles.iconBtn, { backgroundColor: '#dcfce7' }]}
                 onPress={exportExpensesToExcel}
               >
                 <Feather name="download" size={16} color="#16a34a" />
               </TouchableOpacity>
             </View>
 
             {filteredExpenses.length === 0 ? (
               <EmptyState message="No expenses found. Tap Add to create one." />
             ) : (
               <View style={{ gap: 10 }}>
                 {filteredExpenses.map((exp) => (
                   <Card key={exp.id}>
                     <View style={styles.row}>
                       <Text style={styles.itemTitle} numberOfLines={2}>
                         {exp.description}
                       </Text>
                       <View style={{ flexDirection: 'row', gap: 4 }}>
                         <TouchableOpacity
                           onPress={() => openExpenseDrawer(exp)}
                           style={styles.actionBtn}
                         >
                           <Feather name="edit-2" size={14} color="#2563eb" />
                         </TouchableOpacity>
                         <TouchableOpacity
                           onPress={() => setDeleteConfirm(exp)}
                           style={[styles.actionBtn, { backgroundColor: '#fee2e2' }]}
                         >
                           <Feather name="trash-2" size={14} color="#dc2626" />
                         </TouchableOpacity>
                       </View>
                     </View>
                     <View style={[styles.row, { marginTop: 8 }]}>
                       <Pill label={exp.category} color="#2563eb" />
                       <Text style={styles.amount}>
                         KES {Number(exp.amount).toLocaleString()}
                       </Text>
                     </View>
                     <Text style={styles.metaText}>
                       {exp.paymentMethod} • {formatDateOnly(exp.expenseTimestamp)}{' '}
                       {formatTimeOnly(exp.expenseTimestamp)}
                     </Text>
                     {exp.authorizedBy ? (
                       <Text style={styles.metaText}>Auth: {exp.authorizedBy}</Text>
                     ) : null}
                     {exp.notes ? (
                       <Text style={styles.notesText} numberOfLines={2}>
                         {exp.notes}
                       </Text>
                     ) : null}
                   </Card>
                 ))}
               </View>
             )}
           </>
         )}
 
         {/* ================= SUPPLIERS TAB ================= */}
         {activeTab === 'suppliers' && (
           <>
             <View style={styles.sectionHeader}>
               <View style={{ flex: 1 }}>
                 <Text style={styles.sectionTitle}>Supplier Purchases</Text>
                 <Text style={styles.sectionSubtitle}>
                   Track stock, partial payments & credit
                 </Text>
               </View>
               <TouchableOpacity
                 style={[styles.addBtn, { backgroundColor: '#9333ea' }]}
                 onPress={() => openSupplierDrawer()}
               >
                 <Feather name="plus" size={16} color="#fff" />
                 <Text style={styles.addBtnText}>Add</Text>
               </TouchableOpacity>
             </View>
 
             <LinearGradient
               colors={['#fef3c7', '#fed7aa']}
               style={styles.summaryCard}
               start={{ x: 0, y: 0 }}
               end={{ x: 1, y: 1 }}
             >
               <View style={[styles.summaryIcon, { backgroundColor: '#fde68a' }]}>
                 <Feather name="credit-card" size={22} color="#d97706" />
               </View>
               <View style={{ flex: 1 }}>
                 <Text style={styles.summaryLabel}>Total Outstanding Credit</Text>
                 <Text style={styles.summaryValue}>{formatCurrency(totalOutstandingCredit)}</Text>
               </View>
             </LinearGradient>
 
             <View style={styles.searchRow}>
               <View style={styles.searchBox}>
                 <Feather name="search" size={16} color="#94a3b8" />
                 <TextInput
                   style={styles.searchInput}
                   value={supplierSearch}
                   onChangeText={setSupplierSearch}
                   placeholder="Search supplier or product..."
                   placeholderTextColor="#94a3b8"
                 />
               </View>
               <TouchableOpacity
                 style={[styles.iconBtn, { backgroundColor: '#dcfce7' }]}
                 onPress={exportSuppliersToExcel}
               >
                 <Feather name="download" size={16} color="#16a34a" />
               </TouchableOpacity>
             </View>
 
             {loadingSuppliers ? (
               <ActivityIndicator style={{ marginTop: 30 }} color="#9333ea" />
             ) : filteredSupplierPurchases.length === 0 ? (
               <EmptyState icon="truck" message="No supplier purchases found" />
             ) : (
               <View style={{ gap: 10 }}>
                 {filteredSupplierPurchases.map((p) => {
                   const balance = (p.totalCost || 0) - (p.amountPaid || 0);
                   const status =
                     balance === 0 ? 'paid' : p.amountPaid > 0 ? 'partial' : 'credit';
                   const statusColor =
                     status === 'paid' ? '#16a34a' : status === 'partial' ? '#2563eb' : '#d97706';
                   const statusLabel =
                     status === 'paid' ? 'Paid' : status === 'partial' ? 'Partial' : 'Credit';
                   return (
                     <Card key={p.id}>
                       <View style={styles.row}>
                         <Text style={styles.itemTitle} numberOfLines={1}>
                           {p.supplierName}
                         </Text>
                         <Pill label={statusLabel} color={statusColor} />
                       </View>
                       <Text style={styles.itemSubtitle}>
                         {p.productTitle} · {p.quantity} × KES{' '}
                         {Number(p.unitCost).toLocaleString()}
                       </Text>
                       <View style={[styles.row, { marginTop: 8 }]}>
                         <View>
                           <Text style={styles.metaText}>Total</Text>
                           <Text style={styles.amount}>
                             KES {Number(p.totalCost).toLocaleString()}
                           </Text>
                         </View>
                         <View>
                           <Text style={styles.metaText}>Paid</Text>
                           <Text style={[styles.amount, { color: '#16a34a' }]}>
                             KES {Number(p.amountPaid).toLocaleString()}
                           </Text>
                         </View>
                         <View>
                           <Text style={styles.metaText}>Balance</Text>
                           <Text style={[styles.amount, { color: '#dc2626' }]}>
                             KES {balance.toLocaleString()}
                           </Text>
                         </View>
                       </View>
                       <Text style={styles.metaText}>
                         Auth: {p.authorizedBy}
                         {p.dueDate ? ` · Due: ${p.dueDate.toLocaleDateString()}` : ''}
                       </Text>
                       <View style={[styles.row, { marginTop: 10, gap: 8 }]}>
                         {balance > 0 && (
                           <TouchableOpacity
                             style={[styles.actionBtnWide, { backgroundColor: '#dcfce7' }]}
                             onPress={() => setPaymentModal({ purchase: p })}
                           >
                             <Feather name="credit-card" size={14} color="#16a34a" />
                             <Text style={[styles.actionBtnWideText, { color: '#16a34a' }]}>
                               Pay
                             </Text>
                           </TouchableOpacity>
                         )}
                         <TouchableOpacity
                           style={[styles.actionBtnWide, { backgroundColor: '#dbeafe' }]}
                           onPress={() => openSupplierDrawer(p)}
                         >
                           <Feather name="edit-2" size={14} color="#2563eb" />
                           <Text style={[styles.actionBtnWideText, { color: '#2563eb' }]}>
                             Edit
                           </Text>
                         </TouchableOpacity>
                         <TouchableOpacity
                           style={[styles.actionBtnWide, { backgroundColor: '#fee2e2' }]}
                           onPress={() => setDeleteSupplierConfirm(p)}
                         >
                           <Feather name="trash-2" size={14} color="#dc2626" />
                           <Text style={[styles.actionBtnWideText, { color: '#dc2626' }]}>
                             Delete
                           </Text>
                         </TouchableOpacity>
                       </View>
                     </Card>
                   );
                 })}
               </View>
             )}
           </>
         )}
 
         {/* ================= DEBTS TAB ================= */}
         {activeTab === 'debts' && (
           <>
             <View style={styles.sectionHeader}>
               <View style={{ flex: 1 }}>
                 <Text style={styles.sectionTitle}>Debts & Loans</Text>
                 <Text style={styles.sectionSubtitle}>Each payment creates an expense</Text>
               </View>
               <TouchableOpacity style={styles.addBtn} onPress={() => openDebtDrawer()}>
                 <Feather name="plus" size={16} color="#fff" />
                 <Text style={styles.addBtnText}>Add</Text>
               </TouchableOpacity>
             </View>
 
             <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
               <LinearGradient colors={['#dbeafe', '#e0e7ff']} style={styles.miniSummary}>
                 <Text style={styles.miniSummaryLabel}>Principal</Text>
                 <Text style={styles.miniSummaryValue} numberOfLines={1} adjustsFontSizeToFit>
                   {formatCurrency(totalDebtPrincipal)}
                 </Text>
               </LinearGradient>
               <LinearGradient colors={['#fef3c7', '#fed7aa']} style={styles.miniSummary}>
                 <Text style={styles.miniSummaryLabel}>Outstanding</Text>
                 <Text
                   style={[styles.miniSummaryValue, { color: '#dc2626' }]}
                   numberOfLines={1}
                   adjustsFontSizeToFit
                 >
                   {formatCurrency(totalDebtOutstanding)}
                 </Text>
               </LinearGradient>
               <LinearGradient colors={['#d1fae5', '#a7f3d0']} style={styles.miniSummary}>
                 <Text style={styles.miniSummaryLabel}>Paid</Text>
                 <Text
                   style={[styles.miniSummaryValue, { color: '#16a34a' }]}
                   numberOfLines={1}
                   adjustsFontSizeToFit
                 >
                   {formatCurrency(totalDebtPrincipal - totalDebtOutstanding)}
                 </Text>
               </LinearGradient>
             </View>
 
             <View style={styles.searchRow}>
               <View style={styles.searchBox}>
                 <Feather name="search" size={16} color="#94a3b8" />
                 <TextInput
                   style={styles.searchInput}
                   value={debtSearch}
                   onChangeText={setDebtSearch}
                   placeholder="Search by creditor..."
                   placeholderTextColor="#94a3b8"
                 />
               </View>
               <TouchableOpacity
                 style={[styles.iconBtn, { backgroundColor: '#dcfce7' }]}
                 onPress={exportDebtsToExcel}
               >
                 <Feather name="download" size={16} color="#16a34a" />
               </TouchableOpacity>
             </View>
 
             {loadingDebts ? (
               <ActivityIndicator style={{ marginTop: 30 }} color="#2563eb" />
             ) : paginatedDebts.length === 0 ? (
               <EmptyState icon="briefcase" message="No debts or loans found" />
             ) : (
               <>
                 <View style={{ gap: 10 }}>
                   {paginatedDebts.map((debt) => {
                     const balance = debt.remainingBalance;
                     const statusLabel = debt.status === 'paid' ? 'Paid' : 'Active';
                     const statusColor = debt.status === 'paid' ? '#16a34a' : '#d97706';
                     const typeColor =
                       debt.type === 'bank'
                         ? '#2563eb'
                         : debt.type === 'saccos'
                         ? '#9333ea'
                         : '#16a34a';
                     return (
                       <Card key={debt.id}>
                         <View style={styles.row}>
                           <Text style={styles.itemTitle} numberOfLines={1}>
                             {debt.creditor}
                           </Text>
                           <View style={{ flexDirection: 'row', gap: 4 }}>
                             <Pill label={debt.type.toUpperCase()} color={typeColor} />
                             <Pill label={statusLabel} color={statusColor} />
                           </View>
                         </View>
                         <View style={[styles.row, { marginTop: 8 }]}>
                           <View>
                             <Text style={styles.metaText}>Principal</Text>
                             <Text style={styles.amount}>
                               {formatCurrency(debt.principal)}
                             </Text>
                           </View>
                           <View>
                             <Text style={styles.metaText}>Paid</Text>
                             <Text style={[styles.amount, { color: '#16a34a' }]}>
                               {formatCurrency(debt.amountPaid)}
                             </Text>
                           </View>
                           <View>
                             <Text style={styles.metaText}>Balance</Text>
                             <Text style={[styles.amount, { color: '#dc2626' }]}>
                               {formatCurrency(balance)}
                             </Text>
                           </View>
                         </View>
                         <Text style={styles.metaText}>
                           Interest: {debt.interestRate}% · Total: {formatCurrency(debt.totalAmount)}
                         </Text>
                         <Text style={styles.metaText}>
                           Auth: {debt.authorizedBy}
                           {debt.dueDate ? ` · Due: ${debt.dueDate.toLocaleDateString()}` : ''}
                         </Text>
                         <View style={[styles.row, { marginTop: 10, gap: 8 }]}>
                           {balance > 0 && (
                             <TouchableOpacity
                               style={[styles.actionBtnWide, { backgroundColor: '#dcfce7' }]}
                               onPress={() => setDebtPaymentModal({ debt })}
                             >
                               <Feather name="credit-card" size={14} color="#16a34a" />
                               <Text style={[styles.actionBtnWideText, { color: '#16a34a' }]}>
                                 Pay
                               </Text>
                             </TouchableOpacity>
                           )}
                           <TouchableOpacity
                             style={[styles.actionBtnWide, { backgroundColor: '#dbeafe' }]}
                             onPress={() => openDebtDrawer(debt)}
                           >
                             <Feather name="edit-2" size={14} color="#2563eb" />
                             <Text style={[styles.actionBtnWideText, { color: '#2563eb' }]}>
                               Edit
                             </Text>
                           </TouchableOpacity>
                           <TouchableOpacity
                             style={[styles.actionBtnWide, { backgroundColor: '#fee2e2' }]}
                             onPress={() => setDeleteDebtConfirm(debt)}
                           >
                             <Feather name="trash-2" size={14} color="#dc2626" />
                             <Text style={[styles.actionBtnWideText, { color: '#dc2626' }]}>
                               Delete
                             </Text>
                           </TouchableOpacity>
                         </View>
                       </Card>
                     );
                   })}
                 </View>
                 {debtTotalPages > 1 && (
                   <View style={styles.pagination}>
                     <TouchableOpacity
                       onPress={() => setDebtCurrentPage((p) => Math.max(1, p - 1))}
                       disabled={debtCurrentPage === 1}
                       style={[styles.paginationBtn, debtCurrentPage === 1 && { opacity: 0.4 }]}
                     >
                       <Text>Prev</Text>
                     </TouchableOpacity>
                     <Text style={styles.paginationText}>
                       Page {debtCurrentPage} of {debtTotalPages}
                     </Text>
                     <TouchableOpacity
                       onPress={() =>
                         setDebtCurrentPage((p) => Math.min(debtTotalPages, p + 1))
                       }
                       disabled={debtCurrentPage === debtTotalPages}
                       style={[
                         styles.paginationBtn,
                         debtCurrentPage === debtTotalPages && { opacity: 0.4 },
                       ]}
                     >
                       <Text>Next</Text>
                     </TouchableOpacity>
                   </View>
                 )}
               </>
             )}
           </>
         )}
 
         {/* ================= SALARIES TAB ================= */}
         {activeTab === 'salaries' && (
           <>
             <View style={styles.sectionHeader}>
               <View style={{ flex: 1 }}>
                 <Text style={styles.sectionTitle}>Workers</Text>
                 <Text style={styles.sectionSubtitle}>Manage your workforce</Text>
               </View>
               <TouchableOpacity style={styles.addBtn} onPress={() => openWorkerDrawer()}>
                 <Feather name="user-plus" size={14} color="#fff" />
                 <Text style={styles.addBtnText}>Add</Text>
               </TouchableOpacity>
             </View>
 
             <View style={styles.searchRow}>
               <View style={styles.searchBox}>
                 <Feather name="search" size={16} color="#94a3b8" />
                 <TextInput
                   style={styles.searchInput}
                   value={workerSearch}
                   onChangeText={setWorkerSearch}
                   placeholder="Search workers..."
                   placeholderTextColor="#94a3b8"
                 />
               </View>
             </View>
 
             {loadingWorkers ? (
               <ActivityIndicator style={{ marginTop: 20 }} color="#2563eb" />
             ) : filteredWorkers.length === 0 ? (
               <EmptyState icon="users" message="No workers found" />
             ) : (
               <View style={{ gap: 10, marginBottom: 20 }}>
                 {filteredWorkers.map((w) => (
                   <Card key={w.id}>
                     <View style={styles.row}>
                       <View style={{ flex: 1 }}>
                         <Text style={styles.itemTitle}>{w.name}</Text>
                         <Text style={styles.itemSubtitle}>{w.position}</Text>
                       </View>
                       <Pill
                         label={w.isActive ? 'Active' : 'Inactive'}
                         color={w.isActive ? '#16a34a' : '#dc2626'}
                       />
                     </View>
                     <View style={[styles.row, { marginTop: 8 }]}>
                       <Text style={styles.metaText}>Base: {formatCurrency(w.baseSalary)}</Text>
                       <Text style={styles.metaText}>{w.phone || 'No phone'}</Text>
                     </View>
                     <View style={[styles.row, { marginTop: 10, gap: 8 }]}>
                       <TouchableOpacity
                         style={[styles.actionBtnWide, { backgroundColor: '#dcfce7' }]}
                         onPress={() => {
                           setSelectedWorkerForPayment(w);
                           setSalaryPaymentDrawer(true);
                         }}
                       >
                         <Feather name="credit-card" size={14} color="#16a34a" />
                         <Text style={[styles.actionBtnWideText, { color: '#16a34a' }]}>
                           Pay
                         </Text>
                       </TouchableOpacity>
                       <TouchableOpacity
                         style={[styles.actionBtnWide, { backgroundColor: '#dbeafe' }]}
                         onPress={() => openWorkerDrawer(w)}
                       >
                         <Feather name="edit-2" size={14} color="#2563eb" />
                         <Text style={[styles.actionBtnWideText, { color: '#2563eb' }]}>
                           Edit
                         </Text>
                       </TouchableOpacity>
                       <TouchableOpacity
                         style={[styles.actionBtnWide, { backgroundColor: '#fee2e2' }]}
                         onPress={() => setDeleteWorkerConfirm(w)}
                       >
                         <Feather name="trash-2" size={14} color="#dc2626" />
                         <Text style={[styles.actionBtnWideText, { color: '#dc2626' }]}>
                           Delete
                         </Text>
                       </TouchableOpacity>
                     </View>
                   </Card>
                 ))}
               </View>
             )}
 
             <View style={[styles.sectionHeader, { marginTop: 10 }]}>
               <View style={{ flex: 1 }}>
                 <Text style={styles.sectionTitle}>Salary History</Text>
                 <Text style={styles.sectionSubtitle}>
                   Each payment is also logged as an expense
                 </Text>
               </View>
               <TouchableOpacity
                 style={[styles.addBtn, { backgroundColor: '#16a34a' }]}
                 onPress={exportSalaryPaymentsToExcel}
               >
                 <Feather name="download" size={14} color="#fff" />
                 <Text style={styles.addBtnText}>Export</Text>
               </TouchableOpacity>
             </View>
 
             <View style={styles.searchRow}>
               <ScrollView
                 horizontal
                 showsHorizontalScrollIndicator={false}
                 contentContainerStyle={{ gap: 8 }}
               >
                 <TouchableOpacity
                   style={[
                     styles.chip,
                     salaryFilterWorker === 'all' && styles.chipActive,
                   ]}
                   onPress={() => setSalaryFilterWorker('all')}
                 >
                   <Text
                     style={[
                       styles.chipText,
                       salaryFilterWorker === 'all' && styles.chipTextActive,
                     ]}
                   >
                     All
                   </Text>
                 </TouchableOpacity>
                 {workers.map((w) => (
                   <TouchableOpacity
                     key={w.id}
                     style={[
                       styles.chip,
                       salaryFilterWorker === w.id && styles.chipActive,
                     ]}
                     onPress={() => setSalaryFilterWorker(w.id)}
                   >
                     <Text
                       style={[
                         styles.chipText,
                         salaryFilterWorker === w.id && styles.chipTextActive,
                       ]}
                     >
                       {w.name}
                     </Text>
                   </TouchableOpacity>
                 ))}
               </ScrollView>
             </View>
 
             {loadingPayments ? (
               <ActivityIndicator style={{ marginTop: 20 }} color="#2563eb" />
             ) : paginatedSalaryPayments.length === 0 ? (
               <EmptyState icon="file-text" message="No salary payments recorded yet" />
             ) : (
               <>
                 <View style={{ gap: 10 }}>
                   {paginatedSalaryPayments.map((p) => (
                     <Card key={p.id}>
                       <View style={styles.row}>
                         <Text style={styles.itemTitle}>{p.employeeName}</Text>
                         <Text style={[styles.amount, { color: '#16a34a' }]}>
                           {formatCurrency(p.amount)}
                         </Text>
                       </View>
                       <Text style={styles.metaText}>
                         {p.paymentDate.toLocaleDateString()} · {p.paymentMethod}
                       </Text>
                       <Text style={styles.metaText}>Auth: {p.authorizedBy}</Text>
                       {p.notes ? (
                         <Text style={styles.notesText} numberOfLines={2}>
                           {p.notes}
                         </Text>
                       ) : null}
                     </Card>
                   ))}
                 </View>
                 {salaryPaymentsTotalPages > 1 && (
                   <View style={styles.pagination}>
                     <TouchableOpacity
                       onPress={() =>
                         setSalaryPaymentsCurrentPage((p) => Math.max(1, p - 1))
                       }
                       disabled={salaryPaymentsCurrentPage === 1}
                       style={[
                         styles.paginationBtn,
                         salaryPaymentsCurrentPage === 1 && { opacity: 0.4 },
                       ]}
                     >
                       <Text>Prev</Text>
                     </TouchableOpacity>
                     <Text style={styles.paginationText}>
                       Page {salaryPaymentsCurrentPage} of {salaryPaymentsTotalPages}
                     </Text>
                     <TouchableOpacity
                       onPress={() =>
                         setSalaryPaymentsCurrentPage((p) =>
                           Math.min(salaryPaymentsTotalPages, p + 1)
                         )
                       }
                       disabled={salaryPaymentsCurrentPage === salaryPaymentsTotalPages}
                       style={[
                         styles.paginationBtn,
                         salaryPaymentsCurrentPage === salaryPaymentsTotalPages && {
                           opacity: 0.4,
                         },
                       ]}
                     >
                       <Text>Next</Text>
                     </TouchableOpacity>
                   </View>
                 )}
               </>
             )}
           </>
         )}
       </ScrollView>
 
       {/* ========== EXPENSE DRAWER ========== */}
       <DrawerModal
         visible={drawerVisible}
         onClose={() => setDrawerVisible(false)}
         title={editingExpense ? 'Edit Expense' : 'Add New Expense'}
         footer={
           <View style={{ flexDirection: 'row', gap: 10 }}>
             <TouchableOpacity
               onPress={() => setDrawerVisible(false)}
               style={[styles.ghostBtn, { flex: 1 }]}
             >
               <Text style={styles.ghostBtnText}>Cancel</Text>
             </TouchableOpacity>
             <TouchableOpacity
               onPress={handleExpenseSubmit}
               disabled={submitting}
               style={[styles.primaryBtn, { flex: 1, opacity: submitting ? 0.7 : 1 }]}
             >
               {submitting ? (
                 <ActivityIndicator size="small" color="#fff" />
               ) : (
                 <Text style={styles.primaryBtnText}>
                   {editingExpense ? 'Update' : 'Add'}
                 </Text>
               )}
             </TouchableOpacity>
           </View>
         }
       >
         <Field
           label="Description *"
           value={formData.description}
           onChangeText={(v) => setFormData({ ...formData, description: v })}
         />
         <Field
           label="Amount (KES) *"
           value={formData.amount}
           keyboardType="numeric"
           onChangeText={(v) => setFormData({ ...formData, amount: v })}
         />
         <SelectField
           label="Category *"
           value={formData.category}
           onSelect={(v) => setFormData({ ...formData, category: v })}
           options={categories}
         />
         <SelectField
           label="Payment Method *"
           value={formData.paymentMethod}
           onSelect={(v) => setFormData({ ...formData, paymentMethod: v })}
           options={paymentMethods}
         />
         <Field
           label="Date & Time * (YYYY-MM-DDTHH:MM)"
           value={formData.expenseDateTime}
           onChangeText={(v) => setFormData({ ...formData, expenseDateTime: v })}
           placeholder="2026-01-15T10:30"
         />
         <Field
           label="Authorized By *"
           value={formData.authorizedBy}
           onChangeText={(v) => setFormData({ ...formData, authorizedBy: v })}
         />
         <TextArea
           label="Notes"
           value={formData.notes}
           onChangeText={(v) => setFormData({ ...formData, notes: v })}
         />
       </DrawerModal>
 
       {/* ========== SUPPLIER DRAWER ========== */}
       <DrawerModal
         visible={supplierDrawerVisible}
         onClose={() => setSupplierDrawerVisible(false)}
         title={editingSupplier ? 'Edit Supplier Purchase' : 'Add Supplier Purchase'}
         footer={
           <View style={{ flexDirection: 'row', gap: 10 }}>
             <TouchableOpacity
               onPress={() => setSupplierDrawerVisible(false)}
               style={[styles.ghostBtn, { flex: 1 }]}
             >
               <Text style={styles.ghostBtnText}>Cancel</Text>
             </TouchableOpacity>
             <TouchableOpacity
               onPress={handleSupplierSubmit}
               disabled={supplierSubmitting}
               style={[
                 styles.primaryBtn,
                 {
                   flex: 1,
                   backgroundColor: '#9333ea',
                   opacity: supplierSubmitting ? 0.7 : 1,
                 },
               ]}
             >
               {supplierSubmitting ? (
                 <ActivityIndicator size="small" color="#fff" />
               ) : (
                 <Text style={styles.primaryBtnText}>
                   {editingSupplier ? 'Update' : 'Add'}
                 </Text>
               )}
             </TouchableOpacity>
           </View>
         }
       >
         <Field
           label="Supplier Name *"
           value={supplierFormData.supplierName}
           onChangeText={(v) =>
             setSupplierFormData({ ...supplierFormData, supplierName: v })
           }
         />
         <Field
           label="Product Title *"
           value={supplierFormData.productTitle}
           onChangeText={(v) =>
             setSupplierFormData({ ...supplierFormData, productTitle: v })
           }
         />
         <Field
           label="Quantity *"
           value={supplierFormData.quantity}
           keyboardType="numeric"
           onChangeText={(v) => setSupplierFormData({ ...supplierFormData, quantity: v })}
           placeholder="e.g. 100"
         />
         <Field
           label="Unit Cost (KES) *"
           value={supplierFormData.unitCost}
           keyboardType="numeric"
           onChangeText={(v) => setSupplierFormData({ ...supplierFormData, unitCost: v })}
           placeholder="e.g. 250.50"
         />
         <Field
           label="Total Cost (KES)"
           value={supplierFormData.totalCost}
           onChangeText={() => {}}
         />
         <Field
           label="Amount Paid Now (KES)"
           value={supplierFormData.amountPaid}
           keyboardType="numeric"
           onChangeText={(v) => setSupplierFormData({ ...supplierFormData, amountPaid: v })}
         />
         <Field
           label="Due Date (YYYY-MM-DD)"
           value={supplierFormData.dueDate}
           onChangeText={(v) => setSupplierFormData({ ...supplierFormData, dueDate: v })}
           placeholder="2026-02-01"
         />
         <Field
           label="Authorized By *"
           value={supplierFormData.authorizedBy}
           onChangeText={(v) =>
             setSupplierFormData({ ...supplierFormData, authorizedBy: v })
           }
         />
         <TextArea
           label="Notes"
           value={supplierFormData.notes}
           onChangeText={(v) => setSupplierFormData({ ...supplierFormData, notes: v })}
         />
       </DrawerModal>
 
       {/* ========== SUPPLIER PAYMENT ========== */}
       <DrawerModal
         visible={!!paymentModal}
         onClose={() => setPaymentModal(null)}
         title="Record Supplier Payment"
         footer={
           <View style={{ flexDirection: 'row', gap: 10 }}>
             <TouchableOpacity
               onPress={() => setPaymentModal(null)}
               style={[styles.ghostBtn, { flex: 1 }]}
             >
               <Text style={styles.ghostBtnText}>Cancel</Text>
             </TouchableOpacity>
             <TouchableOpacity
               onPress={recordSupplierPayment}
               disabled={processingPayment}
               style={[
                 styles.primaryBtn,
                 {
                   flex: 1,
                   backgroundColor: '#16a34a',
                   opacity: processingPayment ? 0.7 : 1,
                 },
               ]}
             >
               {processingPayment ? (
                 <ActivityIndicator size="small" color="#fff" />
               ) : (
                 <Text style={styles.primaryBtnText}>Record Payment</Text>
               )}
             </TouchableOpacity>
           </View>
         }
       >
         {paymentModal && (
           <>
             <View style={styles.infoBox}>
               <Text style={styles.infoLabel}>Supplier</Text>
               <Text style={styles.infoValue}>{paymentModal.purchase.supplierName}</Text>
               <Text style={styles.infoLabel}>Product</Text>
               <Text style={styles.infoValue}>{paymentModal.purchase.productTitle}</Text>
               <Text style={styles.infoLabel}>Total Cost</Text>
               <Text style={styles.infoValue}>
                 {formatCurrency(paymentModal.purchase.totalCost)}
               </Text>
               <Text style={styles.infoLabel}>Already Paid</Text>
               <Text style={styles.infoValue}>
                 {formatCurrency(paymentModal.purchase.amountPaid)}
               </Text>
               <Text style={[styles.infoLabel, { color: '#dc2626' }]}>
                 Remaining Balance
               </Text>
               <Text
                 style={[styles.infoValue, { color: '#dc2626', fontWeight: '700' }]}
               >
                 {formatCurrency(
                   (paymentModal.purchase.totalCost || 0) -
                     (paymentModal.purchase.amountPaid || 0)
                 )}
               </Text>
             </View>
             <Field
               label="Payment Amount (KES) *"
               value={paymentAmount}
               keyboardType="numeric"
               onChangeText={setPaymentAmount}
             />
             <SelectField
               label="Payment Method *"
               value={paymentMethodForSupplier}
               onSelect={setPaymentMethodForSupplier}
               options={paymentMethods}
             />
             <TextArea label="Notes (optional)" value={paymentNotes} onChangeText={setPaymentNotes} />
           </>
         )}
       </DrawerModal>
 
       {/* ========== DEBT DRAWER ========== */}
       <DrawerModal
         visible={debtDrawerVisible}
         onClose={() => setDebtDrawerVisible(false)}
         title={editingDebt ? 'Edit Debt/Loan' : 'Add Debt/Loan'}
         footer={
           <View style={{ flexDirection: 'row', gap: 10 }}>
             <TouchableOpacity
               onPress={() => setDebtDrawerVisible(false)}
               style={[styles.ghostBtn, { flex: 1 }]}
             >
               <Text style={styles.ghostBtnText}>Cancel</Text>
             </TouchableOpacity>
             <TouchableOpacity
               onPress={handleDebtSubmit}
               disabled={debtSubmitting}
               style={[styles.primaryBtn, { flex: 1, opacity: debtSubmitting ? 0.7 : 1 }]}
             >
               {debtSubmitting ? (
                 <ActivityIndicator size="small" color="#fff" />
               ) : (
                 <Text style={styles.primaryBtnText}>
                   {editingDebt ? 'Update' : 'Add'}
                 </Text>
               )}
             </TouchableOpacity>
           </View>
         }
       >
         <Field
           label="Creditor *"
           value={debtFormData.creditor}
           onChangeText={(v) => setDebtFormData({ ...debtFormData, creditor: v })}
         />
         <SelectField
           label="Type *"
           value={debtFormData.type}
           onSelect={(v) => setDebtFormData({ ...debtFormData, type: v })}
           options={['bank', 'saccos', 'loan']}
         />
         <Field
           label="Principal (KES) *"
           value={debtFormData.principal}
           keyboardType="numeric"
           onChangeText={(v) => setDebtFormData({ ...debtFormData, principal: v })}
         />
         <Field
           label="Interest Rate (%)"
           value={debtFormData.interestRate}
           keyboardType="numeric"
           onChangeText={(v) => setDebtFormData({ ...debtFormData, interestRate: v })}
           placeholder="0"
         />
         <Field
           label="Total Amount (Auto)"
           value={debtFormData.totalAmount}
           onChangeText={() => {}}
         />
         <Field
           label="Amount Paid Now (KES)"
           value={debtFormData.amountPaid}
           keyboardType="numeric"
           onChangeText={(v) => setDebtFormData({ ...debtFormData, amountPaid: v })}
         />
         <Field
           label="Due Date (YYYY-MM-DD)"
           value={debtFormData.dueDate}
           onChangeText={(v) => setDebtFormData({ ...debtFormData, dueDate: v })}
         />
         <Field
           label="Authorized By *"
           value={debtFormData.authorizedBy}
           onChangeText={(v) => setDebtFormData({ ...debtFormData, authorizedBy: v })}
         />
         <TextArea
           label="Notes"
           value={debtFormData.notes}
           onChangeText={(v) => setDebtFormData({ ...debtFormData, notes: v })}
         />
       </DrawerModal>
 
       {/* ========== DEBT PAYMENT ========== */}
       <DrawerModal
         visible={!!debtPaymentModal}
         onClose={() => setDebtPaymentModal(null)}
         title="Record Debt Payment"
         footer={
           <View style={{ flexDirection: 'row', gap: 10 }}>
             <TouchableOpacity
               onPress={() => setDebtPaymentModal(null)}
               style={[styles.ghostBtn, { flex: 1 }]}
             >
               <Text style={styles.ghostBtnText}>Cancel</Text>
             </TouchableOpacity>
             <TouchableOpacity
               onPress={recordDebtPayment}
               disabled={processingDebtPayment}
               style={[
                 styles.primaryBtn,
                 {
                   flex: 1,
                   backgroundColor: '#16a34a',
                   opacity: processingDebtPayment ? 0.7 : 1,
                 },
               ]}
             >
               {processingDebtPayment ? (
                 <ActivityIndicator size="small" color="#fff" />
               ) : (
                 <Text style={styles.primaryBtnText}>Record Payment</Text>
               )}
             </TouchableOpacity>
           </View>
         }
       >
         {debtPaymentModal && (
           <>
             <View style={styles.infoBox}>
               <Text style={styles.infoLabel}>Creditor</Text>
               <Text style={styles.infoValue}>{debtPaymentModal.debt.creditor}</Text>
               <Text style={styles.infoLabel}>Total Amount</Text>
               <Text style={styles.infoValue}>
                 {formatCurrency(debtPaymentModal.debt.totalAmount)}
               </Text>
               <Text style={styles.infoLabel}>Already Paid</Text>
               <Text style={styles.infoValue}>
                 {formatCurrency(debtPaymentModal.debt.amountPaid)}
               </Text>
               <Text style={[styles.infoLabel, { color: '#dc2626' }]}>Remaining</Text>
               <Text
                 style={[styles.infoValue, { color: '#dc2626', fontWeight: '700' }]}
               >
                 {formatCurrency(debtPaymentModal.debt.remainingBalance)}
               </Text>
             </View>
             <Field
               label="Payment Amount (KES) *"
               value={debtPaymentAmount}
               keyboardType="numeric"
               onChangeText={setDebtPaymentAmount}
             />
             <SelectField
               label="Payment Method *"
               value={debtPaymentMethod}
               onSelect={setDebtPaymentMethod}
               options={paymentMethods}
             />
             <TextArea
               label="Notes (optional)"
               value={debtPaymentNotes}
               onChangeText={setDebtPaymentNotes}
             />
           </>
         )}
       </DrawerModal>
 
       {/* ========== WORKER DRAWER ========== */}
       <DrawerModal
         visible={workerDrawerVisible}
         onClose={() => setWorkerDrawerVisible(false)}
         title={editingWorker ? 'Edit Worker' : 'Add New Worker'}
         footer={
           <View style={{ flexDirection: 'row', gap: 10 }}>
             <TouchableOpacity
               onPress={() => setWorkerDrawerVisible(false)}
               style={[styles.ghostBtn, { flex: 1 }]}
             >
               <Text style={styles.ghostBtnText}>Cancel</Text>
             </TouchableOpacity>
             <TouchableOpacity
               onPress={handleWorkerSubmit}
               disabled={workerSubmitting}
               style={[
                 styles.primaryBtn,
                 { flex: 1, opacity: workerSubmitting ? 0.7 : 1 },
               ]}
             >
               {workerSubmitting ? (
                 <ActivityIndicator size="small" color="#fff" />
               ) : (
                 <Text style={styles.primaryBtnText}>
                   {editingWorker ? 'Update' : 'Add'}
                 </Text>
               )}
             </TouchableOpacity>
           </View>
         }
       >
         <Field
           label="Full Name *"
           value={workerFormData.name}
           onChangeText={(v) => setWorkerFormData({ ...workerFormData, name: v })}
         />
         <Field
           label="Position *"
           value={workerFormData.position}
           onChangeText={(v) => setWorkerFormData({ ...workerFormData, position: v })}
         />
         <Field
           label="Base Salary (KES) *"
           value={workerFormData.baseSalary}
           keyboardType="numeric"
           onChangeText={(v) => setWorkerFormData({ ...workerFormData, baseSalary: v })}
         />
         <Field
           label="Phone"
           value={workerFormData.phone}
           keyboardType="phone-pad"
           onChangeText={(v) => setWorkerFormData({ ...workerFormData, phone: v })}
         />
         <Field
           label="Email"
           value={workerFormData.email}
           keyboardType="email-address"
           onChangeText={(v) => setWorkerFormData({ ...workerFormData, email: v })}
         />
         <Field
           label="Hired Date (YYYY-MM-DD)"
           value={workerFormData.hiredDate}
           onChangeText={(v) => setWorkerFormData({ ...workerFormData, hiredDate: v })}
         />
         <TouchableOpacity
           onPress={() =>
             setWorkerFormData({ ...workerFormData, isActive: !workerFormData.isActive })
           }
           style={styles.checkboxRow}
         >
           <View
             style={[
               styles.checkbox,
               workerFormData.isActive && {
                 backgroundColor: '#2563eb',
                 borderColor: '#2563eb',
               },
             ]}
           >
             {workerFormData.isActive && <Feather name="check" size={14} color="#fff" />}
           </View>
           <Text style={{ marginLeft: 8, color: '#334155' }}>
             Active (eligible for salary)
           </Text>
         </TouchableOpacity>
       </DrawerModal>
 
       {/* ========== SALARY PAYMENT ========== */}
       <DrawerModal
         visible={salaryPaymentDrawer && !!selectedWorkerForPayment}
         onClose={() => {
           setSalaryPaymentDrawer(false);
           setSelectedWorkerForPayment(null);
         }}
         title="Pay Salary"
         footer={
           <View style={{ flexDirection: 'row', gap: 10 }}>
             <TouchableOpacity
               onPress={() => {
                 setSalaryPaymentDrawer(false);
                 setSelectedWorkerForPayment(null);
               }}
               style={[styles.ghostBtn, { flex: 1 }]}
             >
               <Text style={styles.ghostBtnText}>Cancel</Text>
             </TouchableOpacity>
             <TouchableOpacity
               onPress={recordSalaryPayment}
               disabled={processingSalaryPayment}
               style={[
                 styles.primaryBtn,
                 {
                   flex: 1,
                   backgroundColor: '#16a34a',
                   opacity: processingSalaryPayment ? 0.7 : 1,
                 },
               ]}
             >
               {processingSalaryPayment ? (
                 <ActivityIndicator size="small" color="#fff" />
               ) : (
                 <Text style={styles.primaryBtnText}>Record Payment</Text>
               )}
             </TouchableOpacity>
           </View>
         }
       >
         {selectedWorkerForPayment && (
           <>
             <View style={styles.infoBox}>
               <Text style={styles.infoLabel}>Worker</Text>
               <Text style={styles.infoValue}>{selectedWorkerForPayment.name}</Text>
               <Text style={styles.infoLabel}>Position</Text>
               <Text style={styles.infoValue}>{selectedWorkerForPayment.position}</Text>
               <Text style={styles.infoLabel}>Base Salary</Text>
               <Text style={styles.infoValue}>
                 {formatCurrency(selectedWorkerForPayment.baseSalary)}
               </Text>
             </View>
             <Field
               label="Amount Paid (KES) *"
               value={salaryPaymentAmount}
               keyboardType="numeric"
               onChangeText={setSalaryPaymentAmount}
               placeholder={`e.g. ${selectedWorkerForPayment.baseSalary}`}
             />
             <SelectField
               label="Payment Method *"
               value={salaryPaymentMethod}
               onSelect={setSalaryPaymentMethod}
               options={paymentMethods}
             />
             <Field
               label="Authorized By *"
               value={salaryPaymentAuthorizedBy}
               onChangeText={setSalaryPaymentAuthorizedBy}
             />
             <TextArea
               label="Notes (optional)"
               value={salaryPaymentNotes}
               onChangeText={setSalaryPaymentNotes}
             />
           </>
         )}
       </DrawerModal>
 
       {/* ========== CONFIRMATIONS ========== */}
       <ConfirmModal
         visible={!!deleteConfirm}
         title="Delete Expense"
         message={`Delete "${deleteConfirm?.description}"? This cannot be undone.`}
         onConfirm={() => handleExpenseDelete(deleteConfirm)}
         onCancel={() => setDeleteConfirm(null)}
       />
       <ConfirmModal
         visible={!!deleteSupplierConfirm}
         title="Delete Supplier Purchase"
         message={`Delete purchase from "${deleteSupplierConfirm?.supplierName}"?`}
         onConfirm={() => deleteSupplierPurchase(deleteSupplierConfirm)}
         onCancel={() => setDeleteSupplierConfirm(null)}
       />
       <ConfirmModal
         visible={!!deleteDebtConfirm}
         title="Delete Debt"
         message={`Delete debt for "${deleteDebtConfirm?.creditor}"? Expense entries will remain.`}
         onConfirm={() => deleteDebt(deleteDebtConfirm)}
         onCancel={() => setDeleteDebtConfirm(null)}
       />
       <ConfirmModal
         visible={!!deleteWorkerConfirm}
         title="Delete Worker"
         message={`Delete "${deleteWorkerConfirm?.name}"? Salary history will be kept.`}
         onConfirm={() => deleteWorker(deleteWorkerConfirm)}
         onCancel={() => setDeleteWorkerConfirm(null)}
       />
     </SafeAreaView>
   );
 }
 
 // ==================== STYLES ====================
 const styles = StyleSheet.create({
   safeArea: { flex: 1, backgroundColor: '#f8fafc' },
   loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
   loadingSpinner: {
     width: 78,
     height: 78,
     borderRadius: 39,
     justifyContent: 'center',
     alignItems: 'center',
     marginBottom: 16,
   },
   loadingText: { color: '#475569', fontSize: 14, fontWeight: '600' },
 
   tabsWrapper: {
     backgroundColor: '#fff',
     borderBottomWidth: 1,
     borderBottomColor: '#e2e8f0',
   },
   tabsScroll: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
   tabBtn: {
     flexDirection: 'row',
     alignItems: 'center',
     gap: 6,
     paddingHorizontal: 14,
     paddingVertical: 8,
     borderRadius: 20,
     backgroundColor: '#f1f5f9',
   },
   tabBtnActive: { backgroundColor: '#dbeafe' },
   tabLabel: { fontSize: 13, fontWeight: '600', color: '#64748b' },
   tabLabelActive: { color: '#2563eb' },
 
   sectionHeader: {
     flexDirection: 'row',
     alignItems: 'center',
     justifyContent: 'space-between',
     marginBottom: 12,
   },
   sectionTitle: { fontSize: 20, fontWeight: '800', color: '#0f172a' },
   sectionSubtitle: { fontSize: 12, color: '#64748b', marginTop: 2 },
   addBtn: {
     flexDirection: 'row',
     alignItems: 'center',
     gap: 6,
     backgroundColor: '#2563eb',
     paddingHorizontal: 12,
     paddingVertical: 8,
     borderRadius: 10,
   },
   addBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
 
   summaryCard: {
     flexDirection: 'row',
     alignItems: 'center',
     gap: 12,
     padding: 14,
     borderRadius: 14,
     marginBottom: 14,
   },
   summaryIcon: {
     width: 42,
     height: 42,
     borderRadius: 21,
     backgroundColor: '#bfdbfe',
     justifyContent: 'center',
     alignItems: 'center',
   },
   summaryLabel: { fontSize: 12, color: '#475569' },
   summaryValue: { fontSize: 18, fontWeight: '800', color: '#0f172a' },
 
   miniSummary: {
     flex: 1,
     padding: 12,
     borderRadius: 12,
   },
   miniSummaryLabel: { fontSize: 10, color: '#475569', fontWeight: '600' },
   miniSummaryValue: {
     fontSize: 13,
     fontWeight: '800',
     color: '#0f172a',
     marginTop: 2,
   },
 
   searchRow: {
     flexDirection: 'row',
     alignItems: 'center',
     gap: 8,
     marginBottom: 12,
   },
   searchBox: {
     flex: 1,
     flexDirection: 'row',
     alignItems: 'center',
     gap: 8,
     backgroundColor: '#fff',
     borderRadius: 10,
     borderWidth: 1,
     borderColor: '#e2e8f0',
     paddingHorizontal: 12,
     height: 42,
   },
   searchInput: { flex: 1, fontSize: 13, color: '#0f172a' },
   iconBtn: {
     width: 42,
     height: 42,
     borderRadius: 10,
     backgroundColor: '#dbeafe',
     justifyContent: 'center',
     alignItems: 'center',
   },
 
   card: {
     backgroundColor: '#fff',
     borderRadius: 12,
     padding: 12,
     borderWidth: 1,
     borderColor: '#f1f5f9',
     shadowColor: '#000',
     shadowOffset: { width: 0, height: 1 },
     shadowOpacity: 0.03,
     shadowRadius: 4,
     elevation: 1,
   },
   row: {
     flexDirection: 'row',
     justifyContent: 'space-between',
     alignItems: 'center',
   },
   itemTitle: { fontSize: 14, fontWeight: '700', color: '#0f172a', flex: 1, marginRight: 8 },
   itemSubtitle: { fontSize: 12, color: '#475569', marginTop: 2 },
   amount: { fontSize: 14, fontWeight: '700', color: '#0f172a' },
   metaText: { fontSize: 11, color: '#64748b', marginTop: 3 },
   notesText: {
     fontSize: 11,
     color: '#94a3b8',
     marginTop: 4,
     fontStyle: 'italic',
   },
 
   pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
   pillText: { fontSize: 10, fontWeight: '700' },
 
   actionBtn: {
     width: 28,
     height: 28,
     borderRadius: 8,
     backgroundColor: '#dbeafe',
     justifyContent: 'center',
     alignItems: 'center',
   },
   actionBtnWide: {
     flexDirection: 'row',
     alignItems: 'center',
     gap: 4,
     paddingHorizontal: 10,
     paddingVertical: 6,
     borderRadius: 8,
   },
   actionBtnWideText: { fontSize: 11, fontWeight: '700' },
 
   emptyState: { alignItems: 'center', paddingVertical: 40, gap: 10 },
   emptyText: { color: '#94a3b8', fontSize: 13 },
 
   pagination: {
     flexDirection: 'row',
     justifyContent: 'center',
     alignItems: 'center',
     gap: 12,
     marginTop: 14,
   },
   paginationBtn: {
     backgroundColor: '#e2e8f0',
     paddingHorizontal: 12,
     paddingVertical: 6,
     borderRadius: 8,
   },
   paginationText: { fontSize: 12, color: '#334155' },
 
   chip: {
     paddingHorizontal: 14,
     paddingVertical: 8,
     borderRadius: 20,
     backgroundColor: '#f1f5f9',
     borderWidth: 1,
     borderColor: '#e2e8f0',
   },
   chipActive: { backgroundColor: '#dbeafe', borderColor: '#2563eb' },
   chipText: { fontSize: 12, color: '#475569', fontWeight: '600' },
   chipTextActive: { color: '#2563eb' },
 
   modalOverlay: {
     flex: 1,
     backgroundColor: 'rgba(15,23,42,0.5)',
     justifyContent: 'center',
     alignItems: 'center',
     padding: 20,
   },
   pickerCard: {
     backgroundColor: '#fff',
     borderRadius: 14,
     padding: 8,
     width: '100%',
     maxWidth: 380,
   },
   pickerTitle: {
     fontSize: 13,
     fontWeight: '700',
     color: '#334155',
     padding: 12,
     borderBottomWidth: 1,
     borderBottomColor: '#f1f5f9',
   },
   pickerOption: {
     flexDirection: 'row',
     justifyContent: 'space-between',
     alignItems: 'center',
     paddingHorizontal: 14,
     paddingVertical: 12,
   },
   pickerOptionActive: { backgroundColor: '#eff6ff' },
   pickerOptionText: { fontSize: 14, color: '#334155' },
   pickerOptionTextActive: { color: '#2563eb', fontWeight: '700' },
 
   drawerOverlay: {
     flex: 1,
     backgroundColor: 'rgba(0,0,0,0.5)',
     justifyContent: 'flex-end',
   },
   drawer: {
     backgroundColor: '#fff',
     borderTopLeftRadius: 20,
     borderTopRightRadius: 20,
     maxHeight: '92%',
     flex: 1,
   },
   drawerHeader: {
     flexDirection: 'row',
     justifyContent: 'space-between',
     alignItems: 'center',
     paddingHorizontal: 20,
     paddingVertical: 16,
     borderBottomWidth: 1,
     borderBottomColor: '#f1f5f9',
   },
   drawerTitle: { fontSize: 17, fontWeight: '800', color: '#0f172a' },
   drawerClose: {
     width: 32,
     height: 32,
     borderRadius: 8,
     backgroundColor: '#f1f5f9',
     justifyContent: 'center',
     alignItems: 'center',
   },
   drawerFooter: {
     padding: 16,
     borderTopWidth: 1,
     borderTopColor: '#f1f5f9',
     backgroundColor: '#fff',
   },
 
   fieldLabel: {
     fontSize: 12,
     fontWeight: '600',
     color: '#334155',
     marginBottom: 6,
   },
   input: {
     backgroundColor: '#fff',
     borderWidth: 1,
     borderColor: '#e2e8f0',
     borderRadius: 10,
     paddingHorizontal: 12,
     paddingVertical: 10,
     fontSize: 14,
     color: '#0f172a',
   },
   selectRow: {
     flexDirection: 'row',
     justifyContent: 'space-between',
     alignItems: 'center',
   },
 
   primaryBtn: {
     borderRadius: 12,
     paddingVertical: 13,
     alignItems: 'center',
     justifyContent: 'center',
     backgroundColor: '#2563eb',
   },
   primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
   ghostBtn: {
     paddingVertical: 13,
     alignItems: 'center',
     justifyContent: 'center',
     backgroundColor: '#f1f5f9',
     borderRadius: 12,
   },
   ghostBtnText: { color: '#475569', fontSize: 14, fontWeight: '600' },
 
   infoBox: {
     backgroundColor: '#eff6ff',
     borderRadius: 12,
     padding: 12,
     marginBottom: 16,
     gap: 4,
   },
   infoLabel: { fontSize: 11, color: '#64748b' },
   infoValue: {
     fontSize: 14,
     fontWeight: '700',
     color: '#0f172a',
     marginBottom: 4,
   },
 
   checkboxRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
   checkbox: {
     width: 22,
     height: 22,
     borderRadius: 6,
     borderWidth: 1.5,
     borderColor: '#cbd5e1',
     justifyContent: 'center',
     alignItems: 'center',
   },
 
   confirmCard: {
     backgroundColor: '#fff',
     borderRadius: 16,
     padding: 20,
     width: '100%',
     maxWidth: 380,
   },
   confirmTitle: {
     fontSize: 17,
     fontWeight: '800',
     color: '#0f172a',
     marginBottom: 8,
   },
   confirmMessage: {
     fontSize: 13,
     color: '#475569',
     marginBottom: 20,
     lineHeight: 19,
   },
   confirmActions: { flexDirection: 'row', gap: 10 },
 });