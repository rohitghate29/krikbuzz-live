import type { Team } from '../shared/cricket.ts'

// Every team and player is invented. The first player keeps wicket and the last six bowl.
const team = (name: string, short: string, players: string): Team => ({ name, short, players: players.split(', ') })

export const DEMO_ID = 'demo'

export const fixtures: { id: string; teams: [Team, Team] }[] = [
  {
    id: DEMO_ID,
    teams: [
      team(
        'Konkan Kestrels',
        'KON',
        'Ovi Talgaonkar, Neel Parvatkar, Rudra Shembekar, Kabir Dongre, Yug Mhapankar, Ishan Vartikar, Tej Kolambkar, Soham Ghadigaon, Mihir Lotlekar, Advait Pednekar, Zaid Murumkar',
      ),
      team(
        'Deccan Drummers',
        'DEC',
        'Aarush Vemulaka, Pranav Gollamudi, Vihaan Rachakonda, Nakul Isukapalli, Dhruv Tadepalli, Reyansh Bommidi, Samar Kothapeta, Ayaan Nizampet, Lokesh Pulipaka, Tarun Ganjikunta, Faiz Moinabadi',
      ),
    ],
  },
  {
    id: 'exhibition',
    teams: [
      team(
        'Malwa Meteors',
        'MAL',
        'Kartik Bhadoriya, Ansh Rawatpura, Veer Solankhi, Jatin Mandsauri, Harsh Ujjaini, Nihal Dewaskar, Gopal Ratlami, Aman Sehorey, Parth Neemuchwala, Rohan Khargoni, Imran Dharwale',
      ),
      team(
        'Coromandel Chargers',
        'COR',
        'Kavin Arasur, Nithin Porayar, Selvan Thirukkadai, Aravind Poompuhar, Hari Vedaranyam, Joel Tharangam, Surya Nagoorkar, Bala Karaikalan, Dinesh Muthupet, Vetri Kodiyakar, Anwar Parangi',
      ),
    ],
  },
]
