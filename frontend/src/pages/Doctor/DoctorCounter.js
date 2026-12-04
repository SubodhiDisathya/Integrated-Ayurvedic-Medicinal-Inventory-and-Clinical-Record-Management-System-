import React, { useState, useEffect } from 'react';

// Firebase Imports
import { db } from '../../firebase/firebase';
import { collection, onSnapshot } from 'firebase/firestore';
import SidebarDoc from '../../components/SidebarDoctor';

// CSS File Import
import './DoctorCounter.css';

import heroBanner from '../../assets/ayurvedicdoctor.jpg';

export default function DoctorCounter() {
  // State for Doctor Dashboard Stats
  const [stats, setStats] = useState({
    todayVisits: 0,
    treatmentsCount: 0,
    consultationsCount: 0,
  });

  useEffect(() => {
    const todayStr = new Date().toISOString().split('T')[0];

    // Real-time listener for today's visits / doctor consultations
    const visitsUnsub = onSnapshot(
      collection(db, 'visits'),
      (snapshot) => {
        let todayVisitsCount = 0;
        let consultedCount = 0;

        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          let visitDate = '';

          if (data.visitDate && typeof data.visitDate.toDate === 'function') {
            visitDate = data.visitDate.toDate().toISOString().split('T')[0];
          } else if (data.visitDate) {
            visitDate = String(data.visitDate).split('T')[0];
          } else if (data.createdAt && typeof data.createdAt.toDate === 'function') {
            visitDate = data.createdAt.toDate().toISOString().split('T')[0];
          }

          if (visitDate === todayStr) {
            todayVisitsCount++;
            if (data.status === 'Completed' || data.status === 'සාකච්ඡා සම්පූර්ණ') {
              consultedCount++;
            }
          }
        });

        setStats((prev) => ({
          ...prev,
          todayVisits: todayVisitsCount,
          consultationsCount: consultedCount,
        }));
      },
      (error) => console.error('Error fetching doctor visits:', error)
    );

    const prescriptionsUnsub = onSnapshot(
      collection(db, 'pharmacy_prescriptions'),
      (snapshot) => {
        let treatmentCount = 0;
        snapshot.forEach((prescriptionDoc) => {
          const data = prescriptionDoc.data();
          const medicines = Array.isArray(data.medicines) ? data.medicines : [];
          if (medicines.some((medicine) => medicine.isIssued)) treatmentCount++;
        });
        setStats((prev) => ({ ...prev, treatmentsCount: treatmentCount }));
      },
      (error) => console.error('Error fetching treatment records:', error)
    );

    return () => {
      visitsUnsub();
      prescriptionsUnsub();
    };
  }, []);

  return (
    <div className="doctor-container">
      <SidebarDoc />

      {/* --- Main Content Area --- */}
      <main className="doctor-main">
        {/* Top Header Bar */}
        <header className="top-bar">
          <div className="welcome-msg">
            <span className="leaf-icon">🍃</span> ඔබට සුභ දවසක්!
          </div>
          <div className="top-bar-actions">
            <button className="notification-icon" aria-label="දැනුම්දීම්">
              <i className="bi bi-bell"></i>
              {stats.todayVisits > stats.consultationsCount && (
                <span className="badge">{stats.todayVisits - stats.consultationsCount}</span>
              )}
            </button>
            <button className="user-profile">
              <i className="bi bi-person-circle"></i>
              <span>පිළිගනිමු</span>
            </button>
          </div>
        </header>

        <div className="content-inner">
          {/* --- Wide Hero Banner Section --- */}
          <div className="hero-banner-container">
            <img src={heroBanner} alt="Ayurveda Banner" className="hero-banner-img" />
            <div className="hero-overlay-card">
              <h1 className="hero-title">වෛද්‍ය පුවරුව</h1>
              <p className="hero-subtext">රෝගී සාකච්ඡාව සහ ප්‍රතිකාර නිර්දේශ</p>
              <p className="hero-tagline">ආයුර්වේද සුවය ඔබේ ළඟට</p>
            </div>
          </div>

          {/* Stats Cards Section */}
          <section className="stats-grid-doctor">
            <div className="stat-card">
              <div className="stat-number">{stats.treatmentsCount}</div>
              <div className="stat-info">
                <h4>ප්‍රතිකාර ලේඛනය</h4>
                <p>ලේඛනය</p>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-number">{stats.consultationsCount}</div>
              <div className="stat-info">
                <h4>අද සාකච්ඡා</h4>
                <p>සම්පූර්ණ</p>
              </div>
            </div>
          </section>

          {/* Today Summary */}
          <section className="lower-grid-doctor">
            <div className="card-box summary-box">
              <h3><span className="bar-icon">|</span> අද සාරාංශය</h3>
              <ul className="summary-items">
                <li>
                  <span>සම්පූර්ණ සාකච්ඡා </span>
                  <strong className="count">{stats.consultationsCount}</strong>
                </li>
              </ul>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}