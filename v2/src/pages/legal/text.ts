import { DOMAIN, SOCIAL } from "@/config/brand";
import { PERMITS } from "@/config/contracts";

// Terms of Service and Privacy Policy. Each string goes through t() and is translated separately; {placeholders} are
// filled in by the page: {brand}, {network}, {site}, {contact}, {company}, {law}, {courts}, {regions}.
// Whoever runs the site has to read this through and complete OPERATOR before it goes live.

/** The site's domain, as named in the legal text. */
export const SITE = DOMAIN;
/** Where people can write to. */
export const CONTACT = SOCIAL.x.replace("https://", "");

/** Who operates the site and the legal terms that go with it. All but the company are translated. */
export const OPERATOR = {
  /** A company's or a person's name; empty: the brand's. */
  company: "",
  law: "the laws of the place where {brand} is established",
  courts: "the courts of that place, unless the law where you live requires otherwise",
  regions: "any place under comprehensive UN, US, EU or UK sanctions",
  effective: "December 27, 2026",
};

/** A paragraph, or a bulleted list of items. */
export type Block = string | string[];
export interface LegalDoc {
  title: string;
  intro: string;
  sections: { h: string; body: Block[] }[];
}

export const TERMS: LegalDoc = {
  title: "Terms of Service",
  intro:
    "These terms cover your use of {site} and its interface to the {brand} smart contracts on {network}. By using the site you accept them. If you don't accept them, don't use the site.",
  sections: [
    {
      h: "1. Who we are",
      body: ['The site is operated by {company} ("{brand}", "we"). Contact: {contact}.'],
    },
    {
      h: "2. What {brand} is",
      body: [
        "{brand} is a website that lets people launch and trade tokens through smart contracts on {network}.",
        "We do not hold your funds or the keys to your wallet, do not match orders and do not act as a broker, exchange, custodian or adviser. Every trade is a transaction between your wallet and the contracts.",
        [
          "The contracts run on their own. Nobody, including us, can reverse a transaction.",
          "A token's price comes from its Uniswap pool or its curve. We don't set prices.",
          "We can change or stop the website at any time. The contracts may keep running without it.",
        ],
      ],
    },
    {
      h: "3. Who may use it",
      body: [
        "You may use the site only if all of these are true:",
        [
          "You are at least 18 years old and legally able to accept these terms.",
          "You are not in, or a resident of, a restricted region: {regions}.",
          "You are not subject to sanctions, and you are not acting for anyone who is.",
          "Your use is legal where you are. Checking that is your responsibility.",
        ],
      ],
    },
    {
      h: "4. Wallets and login",
      body: [
        "You use the site with your own {network} wallet. We never hold your keys or your funds, and we can't reverse a transaction.",
        "Saving a profile, following wallets and similar actions ask your wallet to sign a message. Signing it costs nothing and moves no funds.",
        "A quantum key you make on the site is kept in your browser and in your backup file. We can't restore it, its password or anything that only this key can open.",
        "You are responsible for your wallet, your keys and everything done with them.",
      ],
    },
    {
      h: "5. Fees",
      body: [
        "The site shows the fees that apply before you launch or trade. They are charged by the contracts:",
        [
          "Launch: the fee shown in the launch form, if there is one.",
          "Instant pool tokens: 1% of each buy and sale, taken by the token's Uniswap pool. Of the fee on buys the creator gets the share set at launch and {brand} the rest. Of the fee on sales the same share is burned and {brand} gets the rest.",
          "Dividend tokens: 1.5% of each trade on the curve, paid to {brand}, and a tax of 1% to 5% set by the creator. {brand} takes a part of the tax, 20% at most; the rest goes to the holders, the creator and burning, as set at launch. After graduation the Uniswap pool charges 0.3% on top of the tax.",
          "Network fees are paid to the network, not to us.",
        ],
        "The contract owner can change the launch fee, the start price and the creator's share for tokens launched later. A live token keeps the rates it launched with.",
      ],
    },
    {
      h: "6. How tokens work",
      body: [
        [
          "Each token has a fixed supply of 1,000,000,000. An instant pool token trades in its own Uniswap pool from launch. A dividend token trades on a curve first and moves to a Uniswap pool when the curve has sold out.",
          ...(PERMITS
            ? [
                "The liquidity of an instant pool token is held by a contract that has no function to withdraw it. {brand} can replace the code of that contract, and new code could give access to the liquidity. A replacement is public on {network} for at least 48 hours before it takes effect. The contracts of tokens launched before this version can't be changed: nobody can ever withdraw their liquidity.",
                "The liquidity a dividend token gets at its graduation is burned: nobody, including {brand}, can ever withdraw it.",
              ]
            : ["The liquidity from the launch and the graduation is locked for good: nobody, including {brand}, can ever withdraw it."]),
          "Uniswap pools can also be traded through other apps and routers on {network}. Anyone can add liquidity to them and take their own out again.",
          "For the first 366 blocks after the launch of an instant pool token no wallet can hold more than 2% of the supply, apart from what the creator buys in the launch itself. There is no presale and no team allocation in the contracts.",
          "Dividends come only from the tax on trades. How much that will be depends on trading alone, and nobody guarantees any.",
          "Launches made on the site are signed with a post-quantum signature. It proves that a token was launched here with these details. It doesn't vouch for the token or its creator, and it doesn't protect your wallet.",
        ],
      ],
    },
    {
      h: "7. Risks",
      body: [
        "Trading these tokens is high risk. You can lose everything you put in.",
        [
          "Tokens are extremely volatile, have no guaranteed value or liquidity, and most go to zero.",
          "Anyone can launch a token with any name or image. Tokens may be scams or imitations. We don't check or endorse them.",
          "Smart contracts, {network}, bridges, wallets and third-party services can fail or be attacked. No outside audit of our contracts has been published.",
          "The tokenized stocks used as pairs are issued by other companies, which can pause or change them. We have no influence on that.",
          "Moving funds to or from {network} through bridges or exchanges has its own delays, fees and risks.",
          "Laws on tokens differ by country and may change. Taxes are your responsibility.",
        ],
      ],
    },
    {
      h: "8. No advice",
      body: [
        "Nothing on the site is investment, legal or tax advice. Rankings, profit figures, calls, charts and graduation progress are information only, may be wrong or delayed, and are not recommendations. Calls are the opinions of the people who post them. Figures on share images don't predict future results.",
        "Calls from other sites are shown with their source and belong to the people who made them. We don't check them.",
      ],
    },
    {
      h: "9. Your content and conduct",
      body: [
        "You keep your rights in what you post (token names, images, descriptions, profiles, calls) and let us display it on the site and in share images. You confirm you have the right to post it.",
        "You must not:",
        [
          "Commit fraud, impersonate anyone or mislead people about a token.",
          "Manipulate the market or launder money.",
          "Post illegal content, or content that infringes others' rights.",
          "Attack, overload or scrape the site or its API in ways that harm it.",
        ],
      ],
    },
    {
      h: "10. What we can do",
      body: [
        "We can hide a token, profile or call from the site, remove uploaded images and limit access to the site, with or without notice, to meet the law or protect users. We can't remove anything from the chain: a hidden token still exists there and can still be traded.",
        "When a creator has clearly abandoned a token and its community takes it over, we can point the creator's payouts at another wallet.",
      ],
    },
    {
      h: "11. Disclaimers and liability",
      body: [
        'The site is provided "as is" and "as available", with no warranties, to the fullest extent the law allows.',
        "To the fullest extent the law allows, we aren't liable for trading losses, lost profits, lost keys, failed or delayed transactions, the acts of other users, or failures of the contracts, the network or third parties. Our total liability is limited to the fees you paid to us through the site in the 12 months before the claim. Nothing here limits liability that can't legally be limited.",
        "You agree to cover our losses from your breach of these terms or of the law.",
      ],
    },
    {
      h: "12. Changes and law",
      body: [
        "We may change these terms. The date at the top shows the current version, and using the site after a change means you accept it.",
        "These terms are governed by {law}. Disputes go to {courts}.",
        "The English version prevails over any translation.",
      ],
    },
  ],
};

export const PRIVACY: LegalDoc = {
  title: "Privacy Policy",
  intro: "This policy explains what {site} collects, why, and your choices. Blockchains are public by design, so please read section 3.",
  sections: [
    {
      h: "1. Who is responsible",
      body: ["{company} is responsible for your data on this site. Contact: {contact}."],
    },
    {
      h: "2. What we collect",
      body: [
        "We don't ask for your name, email address or ID documents, and we don't set advertising trackers.",
        [
          "Wallet: the address you sign in with.",
          "Profile, if you set one: display name, avatar, banner and bio.",
          "Quantum key, if you link one to your wallet: its public half and the time it was linked. The secret half and its password never reach us.",
          "Activity: the wallets you follow, your notes on them, your likes, and the calls you post with the price at the time.",
          "Uploads: images you add for tokens or your profile.",
          "Sign-in session: a random token that keeps you signed in for up to 7 days.",
          "Failed trades: the reason, the wallet app and the side of the trade, without your address or the amount.",
          "Calls from other sites: we ask GMGN and pump.fun for public calls on tokens launched here, with the author's public name, picture and address.",
          "Server logs: IP address, browser, pages requested and time, kept about 30 days.",
          "Rate limits: IP addresses held briefly in memory to limit abuse.",
        ],
      ],
    },
    {
      h: "3. Public blockchain data",
      body: [
        "Launches, trades, balances, transfers and fee claims are on a public blockchain. We index them to show charts, holders, rankings and profile histories, and anyone can read them without us.",
        "A token's name, picture, description and links are stored on IPFS, where anyone can read and copy them. We can't change or delete data on the blockchain or on IPFS.",
      ],
    },
    {
      h: "4. Why we use it",
      body: [
        [
          "To run the site: show your profile, keep you signed in and display your activity. This is needed to provide what you asked for.",
          "To keep it secure and working: stop abuse, fix faults and enforce the terms.",
          "To meet legal duties.",
        ],
        "We don't sell your data.",
      ],
    },
    {
      h: "5. Who else receives data",
      body: [
        [
          "Cloudflare: delivers and protects the site, and sees your IP address and requests.",
          "Filebase: stores the pictures and files of launched tokens on IPFS.",
          "{network} nodes and RPC providers: receive your transactions and the addresses the site and your wallet look up.",
          "Your wallet, and WalletConnect when you connect a phone with it, under their own policies.",
          "GMGN: the pictures of authors of its calls load from its server, which sees your IP address.",
          "CoinGecko: your browser asks it for the price of OKB when our server has none, and it sees your IP address.",
          "Authorities, when the law requires it.",
        ],
        "Some of these providers work outside your country.",
      ],
    },
    {
      h: "6. Stored in your browser",
      body: [
        "The site keeps settings in your browser's local storage: language, slippage, trade amounts, view choices, your watchlist, your sign-in session and the last wallet you connected. A quantum key is kept there too, encrypted with your password.",
        "You can clear all of it in your browser at any time. A quantum key can then be brought back only from its backup file. We set no cookies; providers such as Cloudflare may use their own.",
      ],
    },
    {
      h: "7. How long we keep it",
      body: [
        [
          "Profiles, follows, notes and calls: until you remove them or ask us to.",
          "The public halves of linked quantum keys: for as long as the site runs, because older launches are checked against them.",
          "Calls from other sites: up to a day for pump.fun and up to 180 days for GMGN.",
          "Sessions: up to 7 days.",
          "Server logs: about 30 days.",
          "Data on the blockchain and on IPFS: permanent, and outside our control.",
        ],
      ],
    },
    {
      h: "8. Your rights",
      body: [
        "Depending on where you live, you can ask to see, correct, delete or export your data, or object to how it's used. Write to {contact}; we will ask you to prove with a signature that the wallet is yours. You can edit your profile on the site yourself. You may complain to your data protection authority.",
      ],
    },
    {
      h: "9. Children",
      body: ["The site is not for anyone under 18."],
    },
    {
      h: "10. Changes",
      body: ["We'll update the date at the top when this policy changes."],
    },
  ],
};
