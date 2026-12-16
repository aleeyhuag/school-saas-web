import { clearPersistedQueryCache } from '../lib/queryCache';
import { createContext, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as authApi from '../api/auth';
import * as branchesApi from '../api/branches';
import * as biometric from '../lib/biometric';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState(null);
  const [school, setSchool] = useState(null);
  const [roles, setRoles] = useState([]);
  const [billingLocked, setBillingLocked] = useState(false);
  const [accessibleSchools, setAccessibleSchools] = useState([]);
  const [loading, setLoading] = useState(true);
  // Device-local, not account state: whether THIS phone has usable biometric
  // hardware, and whether the current user has opted in on THIS phone.
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { isAvailable } = await biometric.checkBiometricAvailability();
      const enabled = await biometric.isBiometricLoginEnabled();
      if (!cancelled) {
        setBiometricSupported(isAvailable);
        setBiometricEnabled(enabled);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const handleBillingLock = () => {
      // The API has already authenticated this request. A billing lock is
      // not a logout condition; preserve the session and let the route guard
      // move the user to the Billing page.
      setBillingLocked(true);
    };

    window.addEventListener('skulag:billing-locked', handleBillingLock);
    return () => window.removeEventListener('skulag:billing-locked', handleBillingLock);
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      setLoading(false);
      return;
    }

    authApi
      .fetchCurrentUser()
      .then((data) => {
        setUser(data.user);
        setSchool(data.school);
        setRoles(data.roles ?? []);
        setBillingLocked(Boolean(data.billing_locked));
        setAccessibleSchools(data.accessible_schools ?? []);
      })
      .catch(() => {
        // Token was invalid/expired — the Axios interceptor handles clearing
        // it and redirecting. A 403 school_disabled intentionally does NOT
        // clear the token; the billing-lock event above handles that state.
      })
      .finally(() => setLoading(false));
  }, []);

  async function login(credentials) {
    const data = await authApi.login({ ...credentials, device_name: 'web' });
    localStorage.setItem('token', data.token);
    // The login response already carries everything /auth/me would return, so there is no second
    // trip to the server (each trip costs ~1-2 s from here). Falls back to /auth/me only if an older
    // API that does not include the school is answering.
    const me = data.school !== undefined ? data : await authApi.fetchCurrentUser();
    setUser(me.user ?? data.user);
    setSchool(me.school);
    setRoles(me.roles ?? data.roles ?? []);
    setBillingLocked(Boolean(me.billing_locked));
    setAccessibleSchools(me.accessible_schools ?? []);
    return data;
  }

  async function hydrateFromToken(token) {
    localStorage.setItem('token', token);
    const me = await authApi.fetchCurrentUser();
    setUser(me.user);
    setSchool(me.school);
    setRoles(me.roles ?? []);
    setBillingLocked(Boolean(me.billing_locked));
    setAccessibleSchools(me.accessible_schools ?? []);
  }

  /**
   * Opt the current user in to fingerprint/face unlock on this device.
   * Must be called with a token this user is currently authenticated with
   * (i.e. right after a normal password login).
   */
  async function enableBiometricLogin() {
    const token = localStorage.getItem('token');
    if (!token) throw new Error('You must be logged in to enable this.');
    await biometric.enableBiometricLogin(token);
    setBiometricEnabled(true);
  }

  async function disableBiometricLogin() {
    await biometric.disableBiometricLogin();
    setBiometricEnabled(false);
  }

  /**
   * Prompts the device fingerprint/face dialog and, on success, restores
   * the session from the token that was saved when the user opted in.
   * Throws on cancel/failure — callers should fall back to the password
   * form rather than surfacing this as a network error.
   */
  async function loginWithBiometrics() {
    const token = await biometric.authenticateAndGetToken();
    await hydrateFromToken(token);
  }

  async function refreshAccessibleSchools() {
    const me = await authApi.fetchCurrentUser();
    setUser(me.user);
    setRoles(me.roles ?? []);
    setSchool(me.school);
    setBillingLocked(Boolean(me.billing_locked));
    setAccessibleSchools(me.accessible_schools ?? []);
  }

  async function refreshCurrentUser() {
    const me = await authApi.fetchCurrentUser();
    setUser(me.user);
    setRoles(me.roles ?? []);
    setSchool(me.school);
    setBillingLocked(Boolean(me.billing_locked));
    setAccessibleSchools(me.accessible_schools ?? []);
    return me;
  }

  async function switchBranch(schoolId) {
    const data = await branchesApi.switchBranch(schoolId);
    setUser(data.user);
    setSchool(data.school);
    setRoles(data.roles ?? []);
    setBillingLocked(false);
    queryClient.clear();
    clearPersistedQueryCache();
    window.location.href = '/';
  }

  async function logout() {
    try {
      await authApi.logout();
    } finally {
      localStorage.removeItem('token');
      // An explicit logout should also retire the biometric-unlock token on
      // this device — otherwise a fingerprint would keep unlocking a session
      // the user just intentionally ended. Re-enabling next login is one tap.
      await biometric.disableBiometricLogin();
      setBiometricEnabled(false);
      setUser(null);
      setSchool(null);
      setRoles([]);
      setBillingLocked(false);
      setAccessibleSchools([]);
      queryClient.clear();
      clearPersistedQueryCache();
    }
  }

  function hasRole(roleOrRoles) {
    const check = Array.isArray(roleOrRoles) ? roleOrRoles : [roleOrRoles];
    return roles.some((r) => check.includes(r));
  }

  return (
    <AuthContext.Provider
      value={{
        user, school, roles, accessibleSchools, billingLocked, loading,
        login, logout, hydrateFromToken, switchBranch, refreshAccessibleSchools, refreshCurrentUser, hasRole,
        isAuthenticated: !!user,
        biometricSupported, biometricEnabled, enableBiometricLogin, disableBiometricLogin, loginWithBiometrics,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
