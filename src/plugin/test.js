import config from '../../config.cjs';
import { sendInteractiveButtons, sendInteractiveList } from '../assistant/interactive.js';

const testButton = async (m, sock) => {
    const prefix = config.PREFIX || '.';
    const command = (m.body || '').trim().toLowerCase();

    if (command === `${prefix}test_click`.toLowerCase()) {
        await m.reply('✅ Test réussi : le clic sur le bouton a bien été reçu.');
        return;
    }

    if (command === `${prefix}test_list_click`.toLowerCase()) {
        await m.reply('✅ Test réussi : le choix dans la liste a bien été reçu.');
        return;
    }

    if (command === `${prefix}testlist`.toLowerCase()) {
        try {
            await sendInteractiveList(sock, m.from, {
                title: 'Test de liste',
                text: 'Sélectionnez le choix ci-dessous.',
                buttonText: 'Tester la liste',
                sections: [{
                    title: 'Test',
                    rows: [{
                        id: `${prefix}test_list_click`,
                        title: 'Tester la réponse',
                        description: 'Le bot doit confirmer le choix.'
                    }]
                }]
            });
        } catch (error) {
            console.error('❌ Échec de la commande .testlist:', error);
            await m.reply('❌ La liste de test n’a pas pu être envoyée. Consultez les logs du bot.');
        }
        return;
    }

    if (command !== `${prefix}test`.toLowerCase()) return;

    try {
        await m.reply('🧪 Commande .test reçue. Envoi du bouton en cours…');
        await sendInteractiveButtons(sock, m.from, {
            text: 'Test interactif : appuyez sur le bouton ci-dessous.',
            buttons: [{
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({
                    display_text: 'Tester le clic',
                    id: `${prefix}test_click`
                })
            }]
        });
    } catch (error) {
        console.error('❌ Échec de la commande .test:', error);
        await m.reply('❌ Le message de test interactif n’a pas pu être envoyé. Consultez les logs du bot.');
    }
};

export default testButton;
