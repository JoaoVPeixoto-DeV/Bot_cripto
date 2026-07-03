Bot_cripto

Monitor de criptomoedas desenvolvido em Python que acompanha o top 15 principais moedas do mercado utilizando a API da CoinGecko.

O sistema realiza verificações periódicas, monitora a variação dos preços e envia alertas automáticos em situações importantes.

Funcionalidades

- Consulta automática das 15 principais criptomoedas.
- Atualização periódica dos dados a cada hora.
- Alerta quando uma moeda registra queda igual ou superior a 5%.
- Monitoramento de conectividade com a API.
- Notificação em caso de falha de conexão.
- Registro automático das verificações realizadas.

Tecnologias Utilizadas

- Python 3
- Requests
- API CoinGecko

Como Funciona

1. O programa consulta os dados das criptomoedas através da API CoinGecko.
2. Os preços são armazenados e comparados entre as verificações.
3. Caso alguma moeda apresente queda de 5% ou mais, um alerta é gerado.
4. Se houver falha na comunicação com a API, o sistema informa o erro automaticamente.
5. O processo é repetido a cada hora.

Objetivo do Projeto

Este projeto foi desenvolvido com o objetivo de praticar:

- Consumo de APIs REST
- Tratamento de exceções
- Automação de tarefas
- Manipulação de dados em Python
- Monitoramento de sistemas

Melhorias Futuras

- Integração com Telegram ou Discord.
- Histórico de preços em banco de dados.
- Dashboard web para visualização dos dados.
- Configuração personalizada de alertas.
- Suporte para mais criptomoedas.

Autor

João Vitor Peixoto

GitHub: https://github.com/JoaoVPeixoto-DeV