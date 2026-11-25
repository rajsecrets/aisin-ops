// Sample owners, admins, reviewers and invites for the new Admin's Team at ?mock=1 (fictional people, @example.com,
// nothing written anywhere). The operators and the viewer come from admin v2's sample (admin-v2/team.mock.js);
// mock-admin is that viewer, here the owner. Times are offsets from now in days.
export default {
  who: { uid: 'mock-admin', name: 'Kavya Rao', email: 'kavya@example.com', source: 'owner' },
  members: [
    { uid: 'mock-admin', role: 'admin', email: 'kavya@example.com', name: 'Kavya Rao', canShortlist: true, addedBy: '', atDays: -120 },
    { uid: 'mock-rohit', role: 'admin', email: 'rohit@example.com', name: 'Rohit Verma', canShortlist: true, addedBy: 'mock-admin', atDays: -60 },
    { uid: 'mock-anil', role: 'reviewer', email: 'anil@example.com', name: 'Anil Suri', canShortlist: false, addedBy: 'mock-rohit', atDays: -13 },
  ],
  invites: [{ email: 'priya@example.com', role: 'reviewer', canShortlist: true, name: 'Priya Nair', invitedBy: 'mock-admin', atDays: -2 }],
};
