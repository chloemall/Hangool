 // context/AuthContext.jsx
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { auth, db } from '../firebase';

const AuthContext = createContext({});

export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [userData, setUserData] = useState(null);
  const [userRole, setUserRole] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    // Safety net: never stay loading more than 6s
    const safetyTimer = setTimeout(() => {
      if (!cancelled) {
        console.warn('Auth timeout — forcing loading=false');
        setLoading(false);
      }
    }, 6000);

    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      if (cancelled) return;
      clearTimeout(safetyTimer);

      if (currentUser) {
        setUser(currentUser);
        try {
          const userDoc = await getDoc(doc(db, 'Users', currentUser.uid));
          if (userDoc.exists()) {
            const data = userDoc.data();
            setUserData(data);
            setUserRole(data.role || 'admin');
          } else {
            setUserData(null);
            setUserRole('admin');
          }
        } catch (error) {
          console.error('Error fetching user data:', error);
          setUserRole('admin');
        }
      } else {
        setUser(null);
        setUserData(null);
        setUserRole(null);
      }
      setLoading(false);
    });

    return () => {
      cancelled = true;
      clearTimeout(safetyTimer);
      unsub();
    };
  }, []);

  const logout = async () => {
    try {
      await signOut(auth);
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  return (
    <AuthContext.Provider value={{ user, userData, userRole, loading, logout }}>
      {children}
    </AuthContext.Provider>
  );
}