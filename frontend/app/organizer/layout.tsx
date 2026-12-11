'use client';

import React from 'react';
import Navbar, { NavItem } from '@/components/Navbar';
import Footer from '@/components/Footer';

const organizerNavItems: NavItem[] = [
    { name: 'Dashboard', href: '/organizer/dashboard', icon: '📊' },
    { name: 'My Events', href: '/organizer/events', icon: '📅' },
    { name: 'Create Event', href: '/organizer/events/create', icon: '➕' },
    { name: 'Scan', href: '/organizer/scan', icon: '📱' },
    { name: 'Leaderboard', href: '/organizer/leaderboard', icon: '🏆' },
    { name: 'Profile', href: '/organizer/profile', icon: '👤' },
];

export default function OrganizerLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <div className="min-h-screen flex flex-col bg-neutral-950 text-white">
            <Navbar navItems={organizerNavItems} homeHref="/organizer/dashboard" />

            <main className="flex-1 pt-20 md:pt-24 pb-12 px-4 md:px-6 w-full max-w-[100vw] overflow-x-hidden">
                {children}
            </main>

            <Footer />
        </div>
    );
}
